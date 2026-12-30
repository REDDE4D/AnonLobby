# SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
# SPDX-License-Identifier: ISC

"""Ensure the Dashboard Account has an open chat with a bot (sends /start).

Idempotent: sending /start again is harmless. Required so the bot can later DM
the account.

Input:  {"apiId": int, "apiHash": str, "sessionString": str, "botUsername": str}
Output: {"ok": true, "botUserId": int}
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
        await client.send_message(entity, "/start")
        emit({"ok": True, "botUserId": entity.id})
    finally:
        await client.disconnect()


if __name__ == "__main__":
    run(main)
