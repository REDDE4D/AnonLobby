# SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
# SPDX-License-Identifier: ISC

"""List bots owned by a saved Telethon account, by parsing @BotFather.

Input:  {"apiId": int, "apiHash": str, "sessionString": str}
Output: {"ok": true, "bots": [{"name": str, "username": str}, ...]}

We send /mybots and parse the inline keyboard. Each button label is the bot's
@username.
"""

from __future__ import annotations

from typing import Any

from _botfather import BOTFATHER, reset_botfather
from _common import emit, emit_error, make_client, run


async def main(data: dict[str, Any]) -> None:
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

        async with client.conversation(BOTFATHER, timeout=30) as conv:
            await conv.send_message("/mybots")
            reply = await conv.get_response()

        bots: list[dict[str, str]] = []
        if reply.buttons:
            for row in reply.buttons:
                for btn in row:
                    text = (getattr(btn, "text", "") or "").strip()
                    if text.startswith("@") and text.lower() != "@back":
                        bots.append({"username": text.lstrip("@"), "name": text})

        emit({"ok": True, "bots": bots, "rawReply": reply.message or ""})
    finally:
        await client.disconnect()


if __name__ == "__main__":
    run(main)
