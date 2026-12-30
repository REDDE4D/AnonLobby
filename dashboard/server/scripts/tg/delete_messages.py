# SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
# SPDX-License-Identifier: ISC

"""Delete (revoke) specific messages in the account's DM with a bot.

Input:  {"apiId": int, "apiHash": str, "sessionString": str,
         "botUsername": str, "messageIds": [int, ...]}
Output: {"ok": true, "deleted": int}

NOTE: resolves the bot by USERNAME (a fresh StringSession client has no cached
access_hash to resolve a bare user_id).
"""

from typing import Any

from _common import emit, emit_error, make_client, run


async def main(data: dict[str, Any]) -> None:
    client = await make_client(
        int(data["apiId"]), data["apiHash"], session_string=data.get("sessionString", "")
    )
    try:
        if not await client.is_user_authorized():
            emit_error("logged_out", "Saved Telethon session is no longer authorized.")
            return
        entity = await client.get_entity(data["botUsername"])
        message_ids = [int(m) for m in data["messageIds"]]
        await client.delete_messages(entity, message_ids, revoke=True)
        emit({"ok": True, "deleted": len(message_ids)})
    finally:
        await client.disconnect()


if __name__ == "__main__":
    run(main)
