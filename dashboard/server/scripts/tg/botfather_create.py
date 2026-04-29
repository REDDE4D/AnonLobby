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

from _botfather import BOTFATHER, extract_token, reset_botfather, text_indicates_error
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

        async with client.conversation(BOTFATHER, timeout=45) as conv:
            await conv.send_message("/newbot")
            reply = (await conv.get_response()).message or ""
            if "name for your bot" not in reply.lower() and "what are we going to call" not in reply.lower():
                emit_error("botfather_unexpected", reply or "BotFather did not ask for a name.")
                return

            await conv.send_message(bot_name)
            reply = (await conv.get_response()).message or ""
            if text_indicates_error(reply):
                emit_error("invalid_name", reply)
                return
            if "username" not in reply.lower():
                emit_error("botfather_unexpected", reply or "BotFather did not ask for a username.")
                return

            await conv.send_message(bot_username)
            reply = (await conv.get_response()).message or ""
            token = extract_token(reply)
            if token is None:
                code = "username_taken" if "taken" in reply.lower() else "invalid_username"
                emit_error(code, reply or "BotFather rejected the username.")
                return

        # Optional: set commands in a fresh conversation (separate /setcommands flow).
        if commands:
            await reset_botfather(client)
            cmd_text = "\n".join(f"{c['command']} - {c['description']}" for c in commands)
            async with client.conversation(BOTFATHER, timeout=45) as conv:
                await conv.send_message("/setcommands")
                await conv.get_response()  # "Choose a bot..."
                await conv.send_message(f"@{bot_username.lstrip('@')}")
                ack = (await conv.get_response()).message or ""
                if "send me" not in ack.lower():
                    # Non-fatal: bot is created, just log the failure inline.
                    emit({
                        "ok": True,
                        "token": token,
                        "botUsername": bot_username,
                        "commandsSet": False,
                        "commandsError": ack,
                    })
                    return
                await conv.send_message(cmd_text)
                final = (await conv.get_response()).message or ""
                commands_set = "success" in final.lower()
                emit({
                    "ok": True,
                    "token": token,
                    "botUsername": bot_username,
                    "commandsSet": commands_set,
                    "commandsError": None if commands_set else final,
                })
                return

        emit({"ok": True, "token": token, "botUsername": bot_username, "commandsSet": False})
    finally:
        await client.disconnect()


if __name__ == "__main__":
    run(main)
