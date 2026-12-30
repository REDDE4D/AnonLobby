# SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
# SPDX-License-Identifier: ISC

"""Create a new bot via @BotFather using a saved Telethon user account.

Input:
    {
      "apiId": int, "apiHash": str, "sessionString": str,
      "botName": str,            # display name (any UTF-8, ~64 chars)
      "botUsername": str,        # must end in 'bot', 5-32 chars
      "commands": [{"command": str, "description": str}, ...] (optional)
    }

Output (success):
    {"ok": true, "token": "<bot:token>", "botUsername": "..."}

Output (failure): standard error envelope from _common.emit_error.
"""

from __future__ import annotations

from typing import Any

from _botfather import (
    BOTFATHER,
    drain_for_token,
    log_bf,
    reset_botfather,
    text_indicates_error,
)
from _common import emit, emit_error, make_client, run


async def main(data: dict[str, Any]) -> None:
    api_id = int(data["apiId"])
    api_hash = data["apiHash"]
    session_string = data["sessionString"]
    bot_name = data["botName"]
    bot_username = data["botUsername"]
    commands = data.get("commands") or []

    client = await make_client(api_id, api_hash, session_string=session_string)
    try:
        if not await client.is_user_authorized():
            emit_error("logged_out", "Saved Telethon session is no longer authorized.")
            return

        await reset_botfather(client)
        log_bf(f"newbot start name={bot_name!r} username={bot_username}")

        # /newbot is a 3-prompt dialog: "name?" → "username?" → token.
        async with client.conversation(BOTFATHER, timeout=60) as conv:
            await conv.send_message("/newbot")
            r1 = (await conv.get_response()).message or ""
            log_bf(f"newbot prompt 1: {r1[:140]!r}")
            if text_indicates_error(r1):
                emit_error("botfather_error", r1)
                return

            await conv.send_message(bot_name)
            r2 = (await conv.get_response()).message or ""
            log_bf(f"newbot prompt 2: {r2[:140]!r}")
            if text_indicates_error(r2):
                emit_error("invalid_name", r2)
                return

            await conv.send_message(bot_username)
            # Drain the rest — BotFather sometimes splits the success
            # message across two replies (info + token).
            token, last_text = await drain_for_token(
                conv,
                max_messages=4,
                confirm_if_asked=False,  # /newbot has no confirmation step
            )
            if token is None:
                code = (
                    "username_taken" if "taken" in last_text.lower()
                    else "invalid_username" if text_indicates_error(last_text)
                    else "botfather_unexpected"
                )
                emit_error(code, last_text or "BotFather did not return a token.")
                return

        # Optional: set commands in a fresh conversation.
        commands_set = False
        commands_error: str | None = None
        if commands:
            await reset_botfather(client)
            cmd_text = "\n".join(f"{c['command']} - {c['description']}" for c in commands)
            try:
                async with client.conversation(BOTFATHER, timeout=45) as conv:
                    await conv.send_message("/setcommands")
                    await conv.get_response()  # picker — discard
                    await conv.send_message(f"@{bot_username.lstrip('@')}")
                    await conv.get_response()  # "Send me the list of commands…" — discard
                    await conv.send_message(cmd_text)
                    final = (await conv.get_response()).message or ""
                    log_bf(f"setcommands final: {final[:140]!r}")
                    commands_set = "success" in final.lower() or "done" in final.lower()
                    if not commands_set:
                        commands_error = final
            except Exception as exc:  # noqa: BLE001 — non-fatal
                commands_error = str(exc)
                log_bf(f"setcommands failed: {exc!r}")

        emit({
            "ok": True,
            "token": token,
            "botUsername": bot_username,
            "commandsSet": commands_set,
            "commandsError": commands_error,
        })
    finally:
        await client.disconnect()


if __name__ == "__main__":
    run(main)
