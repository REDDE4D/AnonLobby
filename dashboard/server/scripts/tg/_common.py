"""Shared helpers for the Telethon CLI bridge scripts.

All scripts read a JSON input file specified via ``--input`` and write a single
JSON object to stdout. Diagnostics go to stderr. Exit code is 0 on success and
1 on handled errors (the JSON output still describes the failure).
"""

from __future__ import annotations

import argparse
import asyncio
import json
import sys
import traceback
from typing import Any, Awaitable, Callable

from telethon import TelegramClient
from telethon.errors import (
    FloodWaitError,
    PhoneCodeExpiredError,
    PhoneCodeInvalidError,
    SessionPasswordNeededError,
    AuthKeyUnregisteredError,
    UserDeactivatedBanError,
)
# AuthKeyNotFound is a transport-layer error; AuthKeyUnregisteredError is the
# RPC-layer counterpart. Both mean "this session is no longer valid".
try:
    from telethon.errors.common import AuthKeyNotFound  # type: ignore
except ImportError:  # pragma: no cover — older telethon versions
    AuthKeyNotFound = None  # type: ignore
from telethon.sessions import StringSession


def read_input() -> dict[str, Any]:
    parser = argparse.ArgumentParser()
    parser.add_argument("--input", required=True, help="Path to JSON input file")
    args = parser.parse_args()
    with open(args.input, "r", encoding="utf-8") as fh:
        return json.load(fh)


def emit(payload: dict[str, Any], *, exit_code: int = 0) -> None:
    sys.stdout.write(json.dumps(payload, ensure_ascii=False))
    sys.stdout.flush()
    sys.exit(exit_code)


def emit_error(code: str, message: str, *, extra: dict[str, Any] | None = None) -> None:
    payload: dict[str, Any] = {"ok": False, "error": code, "message": message}
    if extra:
        payload.update(extra)
    emit(payload, exit_code=1)


async def make_client(api_id: int, api_hash: str, session_string: str = "") -> TelegramClient:
    client = TelegramClient(StringSession(session_string), api_id, api_hash)
    await client.connect()
    return client


def run(coro_factory: Callable[[dict[str, Any]], Awaitable[None]]) -> None:
    """Standard entry point. Reads input, runs coroutine, maps known errors."""
    data = read_input()
    try:
        asyncio.run(coro_factory(data))
    except FloodWaitError as exc:
        emit_error("flood_wait", f"Telegram requested wait of {exc.seconds}s", extra={"seconds": exc.seconds})
    except PhoneCodeInvalidError:
        emit_error("phone_code_invalid", "The login code is incorrect.")
    except PhoneCodeExpiredError:
        emit_error("phone_code_expired", "The login code has expired — request a new one.")
    except SessionPasswordNeededError:
        emit_error("password_required", "Two-step verification password is required.")
    except AuthKeyUnregisteredError:
        emit_error("logged_out", "This Telegram session has been logged out — please re-login the account.")
    except UserDeactivatedBanError:
        emit_error("frozen", "This Telegram account is frozen or deactivated.")
    except Exception as exc:  # noqa: BLE001 — surface anything else as JSON
        # AuthKeyNotFound (telethon.errors.common) is the transport-layer
        # equivalent of AuthKeyUnregisteredError — same fix from the operator's
        # POV: re-login. Match by class name to avoid a brittle import.
        cls_name = exc.__class__.__name__
        if cls_name in ("AuthKeyNotFound", "AuthKeyError", "AuthKeyInvalidError"):
            emit_error(
                "logged_out",
                "Telegram no longer accepts this saved session. Re-login the account from the Telegram Accounts page.",
            )
            return
        traceback.print_exc(file=sys.stderr)
        emit_error("unexpected", str(exc) or cls_name)
