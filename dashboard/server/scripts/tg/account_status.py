# SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
# SPDX-License-Identifier: ISC

"""Verify a saved Telethon session is still authorized.

Input:  {"apiId": int, "apiHash": str, "sessionString": str}
Output: {"ok": true, "authorized": bool, "telegramUserId": int|null,
         "phoneNumber": str|null}
"""

from __future__ import annotations

from typing import Any

from _common import emit, make_client, run


async def main(data: dict[str, Any]) -> None:
    client = await make_client(
        int(data["apiId"]),
        data["apiHash"],
        session_string=data["sessionString"],
    )
    try:
        authorized = await client.is_user_authorized()
        if not authorized:
            emit({"ok": True, "authorized": False, "telegramUserId": None, "phoneNumber": None})
            return
        me = await client.get_me()
        emit({
            "ok": True,
            "authorized": True,
            "telegramUserId": me.id,
            "phoneNumber": getattr(me, "phone", None),
        })
    finally:
        await client.disconnect()


if __name__ == "__main__":
    run(main)
