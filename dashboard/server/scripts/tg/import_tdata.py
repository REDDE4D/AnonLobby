# SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
# SPDX-License-Identifier: ISC

"""Convert a Telegram Desktop ``tdata`` directory into a Telethon session.

Input:
    {"tdataPath": str, "apiId": int, "apiHash": str, "passcode": str (optional)}

Output: {"ok": true, "telegramUserId": int, "phoneNumber": str|null,
         "sessionString": str}

Uses opentele to read ``tdata`` (which is the on-disk format produced by
Telegram Desktop) and converts the active account into a Telethon session.
"""

from __future__ import annotations

import sys
import traceback
from typing import Any

from telethon.sessions import StringSession

from _common import emit, emit_error, run


SCRIPT_VERSION = "import_tdata.py 0.9.10"


async def main(data: dict[str, Any]) -> None:
    # Stamp version on stderr so the bridge surfaces it on errors —
    # confirms which build is actually running on the server.
    print(f"[{SCRIPT_VERSION}] starting", file=sys.stderr, flush=True)

    # Import opentele lazily so a missing dep surfaces as a JSON error
    # (caught by run()'s except Exception) instead of crashing the script
    # at module load with no JSON output.
    try:
        from opentele.td import TDesktop  # type: ignore
        from opentele.api import API, UseCurrentSession  # type: ignore
    except ImportError as exc:
        emit_error(
            "opentele_missing",
            f"opentele is not installed in the tdata-venv: {exc}. "
            "Run `pip install -r server/scripts/tg/requirements.txt` "
            "inside the venv on the server.",
        )
        return

    tdata_path = data["tdataPath"]
    api_id = int(data["apiId"])
    api_hash = data["apiHash"]
    passcode = data.get("passcode") or None

    # opentele exceptions extend BaseException (not Exception) and use a
    # non-standard exception machinery (custom metaclass with overridden
    # __instancecheck__/__subclasscheck__). That makes both `except SomeCls:`
    # and `isinstance(exc, ...)` against opentele classes unreliable —
    # they can raise "issubclass() arg 1 must be a class".
    #
    # So: catch BaseException, identify by class name + module string only,
    # never call isinstance/issubclass on opentele classes. Always print the
    # full traceback to stderr so the bridge can surface it on unknown errors.
    try:
        tdesk = TDesktop(tdata_path, passcode=passcode) if passcode else TDesktop(tdata_path)
    except BaseException as exc:  # noqa: BLE001 — see comment above
        traceback.print_exc(file=sys.stderr)
        cls = type(exc)
        name = getattr(cls, "__name__", "") or ""
        module = getattr(cls, "__module__", "") or ""
        is_opentele = module.startswith("opentele")
        if is_opentele:
            passcode_markers = ("Passcode", "DecryptedDataSize", "DecryptKey")
            if any(m in name for m in passcode_markers):
                emit_error(
                    "tdata_passcode_invalid",
                    "Could not decrypt tdata. The local Telegram Desktop "
                    "passcode is wrong, missing, or set when the tdata has "
                    "none. Disable the local passcode in Telegram Desktop "
                    "(Settings → Privacy and Security → Local Passcode) and "
                    "re-export, or provide the correct passcode.",
                )
                return
            emit_error("tdata_invalid", f"opentele could not read tdata ({name}): {exc}")
            return
        # Non-opentele — emit a generic JSON error rather than risking
        # another issubclass-style failure further up the stack.
        emit_error("tdesktop_load_failed", f"Failed to load tdata ({name}): {exc}")
        return

    if not tdesk.isLoaded():
        emit_error("tdata_invalid", "Could not load tdata — wrong path or passcode.")
        return

    # opentele expects `api` to be an APIData instance (or APIData subclass),
    # NOT a dict. Passing a dict trips its internal `APIData.__subclasscheck__`
    # check with a non-class arg → "TypeError: issubclass() arg 1 must be a
    # class". Build a real APIData from the user-supplied id/hash.
    api_obj = API.TelegramDesktop.Generate()
    api_obj.api_id = api_id
    api_obj.api_hash = api_hash

    # opentele 1.15.1 has a bug in FromTDesktop: when flag=UseCurrentSession
    # and `session` is a Session instance (e.g. StringSession()), it never
    # assigns `auth_session` and crashes with UnboundLocalError. Pass
    # session=None (the str/None code path) and copy the auth data into a
    # StringSession ourselves after the call.
    client = await tdesk.ToTelethon(
        session=None,
        flag=UseCurrentSession,
        api=api_obj,
    )
    try:
        await client.connect()

        # Diagnostic: log what session we'll send to Telegram.
        sess = client.session
        print(
            f"[{SCRIPT_VERSION}] connected; "
            f"dc_id={sess.dc_id} server={sess.server_address} port={sess.port} "
            f"has_auth_key={sess.auth_key is not None}",
            file=sys.stderr,
            flush=True,
        )

        # Telethon's get_me() catches `UnauthorizedError` internally and
        # returns None, which hides the actual Telegram error code (we need
        # to know if it's AUTH_KEY_UNREGISTERED, USER_DEACTIVATED,
        # SESSION_REVOKED, AUTH_KEY_DUPLICATED, etc.). Call GetUsersRequest
        # directly so the specific error class propagates up to run().
        from telethon.tl.functions.users import GetUsersRequest  # type: ignore
        from telethon.tl.types import InputUserSelf  # type: ignore
        users = await client(GetUsersRequest([InputUserSelf()]))
        if not users:
            emit_error(
                "not_authorized",
                "Telegram returned no user for InputUserSelf — auth key looks "
                "valid but is not bound to a user. Re-login the account in "
                "your exporter and re-export.",
            )
            return
        me = users[0]

        ss = StringSession()
        ss.set_dc(sess.dc_id, sess.server_address, sess.port)
        ss.auth_key = sess.auth_key
        session_string = StringSession.save(ss)

        emit({
            "ok": True,
            "telegramUserId": me.id,
            "phoneNumber": getattr(me, "phone", None),
            "sessionString": session_string,
        })
    finally:
        await client.disconnect()


if __name__ == "__main__":
    run(main)
