# SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
# SPDX-License-Identifier: ISC

"""Initiate a Telegram phone-code login.

Input:
    {"apiId": int, "apiHash": str, "phone": str}

Output:
    {"ok": true, "phoneCodeHash": str, "pendingSession": str}

The pendingSession holds the unauthenticated DC handshake. It MUST be passed
back to verify_code.py — Telegram tracks the code against that exact session.
"""

from __future__ import annotations

from typing import Any

from telethon.sessions import StringSession

from _common import emit, make_client, run


async def main(data: dict[str, Any]) -> None:
    client = await make_client(int(data["apiId"]), data["apiHash"])
    try:
        sent = await client.send_code_request(data["phone"])
        pending = StringSession.save(client.session)
        emit({
            "ok": True,
            "phoneCodeHash": sent.phone_code_hash,
            "pendingSession": pending,
        })
    finally:
        await client.disconnect()


if __name__ == "__main__":
    run(main)
