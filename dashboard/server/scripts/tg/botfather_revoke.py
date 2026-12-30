# SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
# SPDX-License-Identifier: ISC

"""Revoke and regenerate a bot's API token via @BotFather.

Input:  {"apiId": int, "apiHash": str, "sessionString": str, "botUsername": str}
Output: {"ok": true, "token": "<new:token>", "botUsername": "..."}

This deactivates the old token. The bot remains; only the token rotates.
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
    bot_username = data["botUsername"].lstrip("@")
    handle = f"@{bot_username}"

    client = await make_client(
        int(data["apiId"]),
        data["apiHash"],
        session_string=data["sessionString"],
    )
    try:
        if not await client.is_user_authorized():
            emit_error("logged_out", "Saved Telethon session is no longer authorized.")
            return

        await reset_botfather(client)
        log_bf(f"revoke start handle={handle}")

        async with client.conversation(BOTFATHER, timeout=45) as conv:
            await conv.send_message("/revoke")
            picker = (await conv.get_response()).message or ""
            log_bf(f"picker: {picker[:140]!r}")

            # Don't validate exact picker wording — BotFather changes copy
            # sometimes. If it sent us an obvious error (e.g. flood), bail
            # early; otherwise just send the bot handle and drain replies.
            if text_indicates_error(picker):
                emit_error("botfather_error", picker)
                return

            await conv.send_message(handle)

            token, last_text = await drain_for_token(conv, max_messages=8)
            if token:
                log_bf("revoke ok")
                emit({"ok": True, "token": token, "botUsername": bot_username})
                return

            code = "bot_not_owned" if text_indicates_error(last_text) else "botfather_unexpected"
            emit_error(code, last_text or "BotFather did not return a new token.")
    finally:
        await client.disconnect()


if __name__ == "__main__":
    run(main)
