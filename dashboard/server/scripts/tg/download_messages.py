# SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
# SPDX-License-Identifier: ISC

"""Download media from specific messages in the account's DM with a bot.

Input:
    {
      "apiId": int, "apiHash": str, "sessionString": str,
      "botUsername": str, "messageIds": [int, ...], "destDir": str
    }
Output:
    {"ok": true, "files": [{"messageId": int, "path": str, "mimeType": str, "size": int}]}

NOTE: the bot is resolved by USERNAME, not by bare user_id. A fresh client
loaded from a StringSession has no cached access_hash for the peer, so
get_entity(int(user_id)) fails with "Could not find the input entity"; resolving
the @username always works via an API call.
"""

import os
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

        dest_dir = data["destDir"]
        os.makedirs(dest_dir, exist_ok=True)
        entity = await client.get_entity(data["botUsername"])
        message_ids = [int(m) for m in data["messageIds"]]
        messages = await client.get_messages(entity, ids=message_ids)

        files = []
        for msg in messages:
            if msg is None or msg.media is None:
                continue
            out_path = os.path.join(dest_dir, str(msg.id))
            saved = await client.download_media(msg, file=out_path)
            if not saved:
                continue
            mime = getattr(getattr(msg, "file", None), "mime_type", None) or "application/octet-stream"
            size = getattr(getattr(msg, "file", None), "size", None) or os.path.getsize(saved)
            files.append({"messageId": msg.id, "path": saved, "mimeType": mime, "size": size})

        if not files:
            emit_error("no_media", "No downloadable media found in the given messages.")
            return
        emit({"ok": True, "files": files})
    finally:
        await client.disconnect()


if __name__ == "__main__":
    run(main)
