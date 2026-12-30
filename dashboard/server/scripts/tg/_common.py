# SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
# SPDX-License-Identifier: ISC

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
        # Match the underlying Telegram error by class name so we don't have
        # to import each subclass explicitly (telethon adds new ones across
        # versions). All these mean "this session is unusable, re-login":
        cls_name = exc.__class__.__name__
        logged_out_classes = {
            "AuthKeyNotFound",
            "AuthKeyError",
            "AuthKeyInvalidError",
            "AuthKeyDuplicatedError",      # session used from another client
            "SessionRevokedError",         # user terminated session in Telegram
            "SessionExpiredError",
            "UserDeactivatedError",
            "UnauthorizedError",           # generic 401 from Telegram
        }
        if cls_name in logged_out_classes:
            emit_error(
                "logged_out",
                f"Telegram rejected the session ({cls_name}: {exc}). "
                "Re-login the account in your exporter and export a fresh tdata.",
                extra={"telegram_error": cls_name},
            )
            return
        traceback.print_exc(file=sys.stderr)
        emit_error("unexpected", f"{cls_name}: {exc}" if str(exc) else cls_name)
