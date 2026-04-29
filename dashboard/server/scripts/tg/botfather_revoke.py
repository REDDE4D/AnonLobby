"""Revoke and regenerate a bot's API token via @BotFather.

Input:  {"apiId": int, "apiHash": str, "sessionString": str, "botUsername": str}
Output: {"ok": true, "token": "<new:token>", "botUsername": "..."}

This deactivates the old token. The bot remains; only the token rotates.
"""

from __future__ import annotations

from typing import Any

from _botfather import BOTFATHER, extract_token, reset_botfather, text_indicates_error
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

        async with client.conversation(BOTFATHER, timeout=45) as conv:
            await conv.send_message("/revoke")
            picker = (await conv.get_response()).message or ""
            if "choose a bot" not in picker.lower():
                emit_error("botfather_unexpected", picker or "BotFather did not show the bot picker.")
                return

            await conv.send_message(handle)
            reply = (await conv.get_response()).message or ""
            token = extract_token(reply)
            if token is None:
                code = "bot_not_owned" if text_indicates_error(reply) else "botfather_unexpected"
                emit_error(code, reply or "BotFather did not return a new token.")
                return

            emit({"ok": True, "token": token, "botUsername": bot_username})
    finally:
        await client.disconnect()


if __name__ == "__main__":
    run(main)
