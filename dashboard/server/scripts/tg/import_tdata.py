"""Convert a Telegram Desktop ``tdata`` directory into a Telethon session.

Input:
    {"tdataPath": str, "apiId": int, "apiHash": str, "passcode": str (optional)}

Output: {"ok": true, "telegramUserId": int, "phoneNumber": str|null,
         "sessionString": str}

Uses opentele to read ``tdata`` (which is the on-disk format produced by
Telegram Desktop) and converts the active account into a Telethon session.
"""

from __future__ import annotations

from typing import Any

from telethon.sessions import StringSession

# opentele is installed in the tdata-venv on the production server.
from opentele.td import TDesktop  # type: ignore
from opentele.api import UseCurrentSession  # type: ignore

from _common import emit, emit_error, run


async def main(data: dict[str, Any]) -> None:
    tdata_path = data["tdataPath"]
    api_id = int(data["apiId"])
    api_hash = data["apiHash"]
    passcode = data.get("passcode") or None

    tdesk = TDesktop(tdata_path, passcode=passcode) if passcode else TDesktop(tdata_path)
    if not tdesk.isLoaded():
        emit_error("tdata_invalid", "Could not load tdata — wrong path or passcode.")
        return

    client = await tdesk.ToTelethon(
        session=StringSession(),
        flag=UseCurrentSession,
        api={"api_id": api_id, "api_hash": api_hash},
    )
    try:
        await client.connect()
        if not await client.is_user_authorized():
            emit_error("not_authorized", "tdata loaded but resulting session is not authorized.")
            return

        me = await client.get_me()
        emit({
            "ok": True,
            "telegramUserId": me.id,
            "phoneNumber": getattr(me, "phone", None),
            "sessionString": StringSession.save(client.session),
        })
    finally:
        await client.disconnect()


if __name__ == "__main__":
    run(main)
