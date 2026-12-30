# SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
# SPDX-License-Identifier: ISC

"""Complete a phone-code login (and optional 2FA password).

Input:
    {
      "apiId": int, "apiHash": str,
      "phone": str, "phoneCodeHash": str, "code": str,
      "pendingSession": str,
      "password": str (optional — for accounts with 2FA enabled)
    }

Output: {"ok": true, "telegramUserId": int, "sessionString": str}
"""

from __future__ import annotations

from typing import Any

from telethon.errors import SessionPasswordNeededError
from telethon.sessions import StringSession

from _common import emit, emit_error, make_client, run


async def main(data: dict[str, Any]) -> None:
    client = await make_client(
        int(data["apiId"]),
        data["apiHash"],
        session_string=data.get("pendingSession", ""),
    )
    try:
        try:
            await client.sign_in(
                phone=data["phone"],
                code=str(data["code"]),
                phone_code_hash=data["phoneCodeHash"],
            )
        except SessionPasswordNeededError:
            password = data.get("password")
            if not password:
                emit_error(
                    "password_required",
                    "This account has 2FA enabled — supply the cloud password.",
                )
                return
            await client.sign_in(password=password)

        me = await client.get_me()
        if me is None:
            emit_error("login_failed", "Sign-in completed but no user is reported.")
            return

        emit({
            "ok": True,
            "telegramUserId": me.id,
            "sessionString": StringSession.save(client.session),
        })
    finally:
        await client.disconnect()


if __name__ == "__main__":
    run(main)
