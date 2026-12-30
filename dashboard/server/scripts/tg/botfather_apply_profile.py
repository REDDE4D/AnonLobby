# SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
# SPDX-License-Identifier: ISC

"""Apply a bot profile to a Telegram bot via @BotFather.

One Telethon session, one connection — runs each enabled setting in sequence
and reports per-setting outcomes back as JSON.

Input:
    {
      "apiId": int, "apiHash": str, "sessionString": str,
      "botUsername": str,
      "profile": {
        "name": str|None,
        "description": str|None,
        "aboutText": str|None,
        "commands": [{"command": str, "description": str}, ...] | None,
        "privacy": "on"|"off"|None,
        "joinGroups": "enable"|"disable"|None,
        "inline": "enable"|"disable"|None,
        "inlinePlaceholder": str|None,
        "profilePicturePath": str|None
      }
    }

Output:
    {
      "ok": true,
      "applied": { "name": true, "description": true, ... },
      "errors": { "name": "reason" } (only set fields with failures)
    }
"""

from __future__ import annotations

import asyncio
import os
import sys
from typing import Any, Optional

from telethon.errors import FloodWaitError

from _botfather import BOTFATHER, reset_botfather, text_indicates_error
from _common import emit, emit_error, make_client, run


# Per-step Telethon conversation timeout. Long enough for BotFather's
# replies (sometimes ~3-5s) but short enough that a hung step doesn't
# stall the whole apply.
STEP_TIMEOUT = 30
# The picture step uploads bytes through Telegram, which is slower than
# the chat-only steps and benefits from a few extra seconds.
PICTURE_TIMEOUT = 90


def log(msg: str) -> None:
    """Progress logging to stderr — visible in pythonBridge stderr capture."""
    print(f"[apply_profile] {msg}", file=sys.stderr, flush=True)


def looks_like_success(text: str) -> bool:
    lowered = text.lower()
    return any(p in lowered for p in ("success", "done!", "done.", "saved", "ok", "alright"))


async def _set_userpic(client, handle: str, picture_path: str) -> tuple[bool, Optional[str]]:
    """Send /setuserpic to BotFather and upload the picture file.

    BotFather has a separate command for this — Bot API cannot set bot
    profile pictures, so this is the only way. The flow is:

      → /setuserpic        ← "Choose a bot…" (picker)
      → @bot_username      ← "OK. Send me the new profile photo for the bot."
      → <photo upload>     ← "Success! Profile picture updated." (or rejection)

    The reply after upload may take a few seconds because Telegram processes
    the image; we use a generous timeout and drain up to 3 messages to catch
    multi-part replies.
    """
    if not os.path.isfile(picture_path):
        return False, f"profile picture not found at {picture_path}"

    try:
        size = os.path.getsize(picture_path)
    except OSError as exc:
        return False, f"could not stat picture: {exc}"
    if size == 0:
        return False, "profile picture file is empty"
    log(f"picture: path={picture_path} size={size}")

    async with client.conversation(BOTFATHER, timeout=PICTURE_TIMEOUT) as conv:
        await conv.send_message("/setuserpic")
        picker = (await conv.get_response()).message or ""
        log(f"picture picker: {picker[:140]!r}")
        if text_indicates_error(picker):
            return False, picker

        await conv.send_message(handle)
        prompt = (await conv.get_response()).message or ""
        log(f"picture prompt: {prompt[:140]!r}")
        if text_indicates_error(prompt):
            return False, prompt

        # Send as photo, not document (telethon auto-detects from extension,
        # but we set force_document=False explicitly so a misnamed file still
        # gets uploaded as a photo).
        await conv.send_file(picture_path, force_document=False)

        # Drain up to 3 replies — BotFather sometimes prepends a "Now uploading…"
        # status message before the actual success or rejection.
        last_text = ""
        for i in range(3):
            try:
                reply = await conv.get_response()
            except asyncio.TimeoutError:
                log(f"picture drain timeout after {i} messages")
                break
            text = reply.message or ""
            last_text = text
            log(f"picture reply[{i}]: {text[:200]!r}")
            if looks_like_success(text):
                return True, None
            if text_indicates_error(text):
                return False, text

        return False, last_text or "BotFather did not acknowledge the upload"


async def _drive_command(
    client,
    handle: str,
    command: str,
    payloads: list[str],
) -> tuple[bool, Optional[str]]:
    """Send a slash command, then send `handle`, then each payload in turn.

    BotFather's exact prompt wording changes over time; rather than asserting
    on intermediate text, we just read each reply and treat the *last* one as
    the verdict — success if it looks like an ack, failure otherwise.
    """
    async with client.conversation(BOTFATHER, timeout=STEP_TIMEOUT) as conv:
        await conv.send_message(command)
        await conv.get_response()  # picker prompt — discarded

        await conv.send_message(handle)
        await conv.get_response()  # secondary prompt — discarded

        last = ""
        for payload in payloads:
            if payload is None:
                continue
            if isinstance(payload, str) and payload.startswith("__file__:"):
                await conv.send_file(payload[len("__file__:"):])
            else:
                await conv.send_message(payload)
            last = (await conv.get_response()).message or ""

        if looks_like_success(last):
            return True, None
        return False, (last[:500] or "BotFather did not acknowledge the change.")


async def main(data: dict[str, Any]) -> None:
    handle = "@" + data["botUsername"].lstrip("@")
    profile = data.get("profile") or {}

    client = await make_client(int(data["apiId"]), data["apiHash"], session_string=data["sessionString"])
    try:
        if not await client.is_user_authorized():
            emit_error("logged_out", "Saved Telethon session is no longer authorized.")
            return

        applied: dict[str, bool] = {}
        errors: dict[str, str] = {}

        async def run_step(key: str, command: str, payloads: list[str]):
            log(f"step={key} command={command}")
            await reset_botfather(client)  # clean BotFather state per step
            try:
                ok, err = await _drive_command(client, handle, command, payloads)
                applied[key] = ok
                if not ok and err:
                    errors[key] = err[:500]
                    log(f"step={key} failed: {err[:120]}")
                else:
                    log(f"step={key} ok={ok}")
            except FloodWaitError as exc:
                applied[key] = False
                errors[key] = f"flood_wait:{exc.seconds}"
                log(f"step={key} flood_wait={exc.seconds}")
            except asyncio.TimeoutError:
                applied[key] = False
                errors[key] = "Telethon conversation timed out"
                log(f"step={key} timeout")
            except Exception as exc:  # noqa: BLE001
                applied[key] = False
                errors[key] = str(exc)[:500]
                log(f"step={key} error: {exc!r}")

        if profile.get("name"):
            await run_step("name", "/setname", [profile["name"]])
        if profile.get("description"):
            await run_step("description", "/setdescription", [profile["description"]])
        if profile.get("aboutText"):
            await run_step("aboutText", "/setabouttext", [profile["aboutText"]])

        commands = profile.get("commands")
        if commands:
            cmd_text = "\n".join(f"{c['command']} - {c['description']}" for c in commands)
            await run_step("commands", "/setcommands", [cmd_text or "/start - Start"])

        privacy = profile.get("privacy")
        if privacy in ("on", "off"):
            await run_step("privacy", "/setprivacy", ["Enable" if privacy == "on" else "Disable"])

        join_groups = profile.get("joinGroups")
        if join_groups in ("enable", "disable"):
            await run_step(
                "joinGroups",
                "/setjoingroups",
                ["Enable" if join_groups == "enable" else "Disable"],
            )

        inline = profile.get("inline")
        if inline in ("enable", "disable"):
            placeholder = profile.get("inlinePlaceholder") or "search"
            payloads = ["Turn on" if inline == "enable" else "Turn off"]
            if inline == "enable":
                # /setinline asks for a placeholder string after enabling.
                payloads.append(placeholder)
            await run_step("inline", "/setinline", payloads)

        if profile.get("profilePicturePath"):
            log("step=profilePicture command=/setuserpic")
            await reset_botfather(client)
            try:
                ok, err = await _set_userpic(client, handle, profile["profilePicturePath"])
                applied["profilePicture"] = ok
                if not ok and err:
                    errors["profilePicture"] = err[:500]
                    log(f"step=profilePicture failed: {err[:120]}")
                else:
                    log(f"step=profilePicture ok={ok}")
            except FloodWaitError as exc:
                applied["profilePicture"] = False
                errors["profilePicture"] = f"flood_wait:{exc.seconds}"
            except asyncio.TimeoutError:
                applied["profilePicture"] = False
                errors["profilePicture"] = "Picture upload timed out"
            except Exception as exc:  # noqa: BLE001
                applied["profilePicture"] = False
                errors["profilePicture"] = str(exc)[:500]
                log(f"step=profilePicture error: {exc!r}")

        emit({"ok": True, "applied": applied, "errors": errors})
    finally:
        await client.disconnect()


if __name__ == "__main__":
    run(main)
