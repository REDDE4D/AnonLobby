# SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
# SPDX-License-Identifier: ISC

"""Shared BotFather primitives (token regex, error phrase detection)."""

from __future__ import annotations

import asyncio
import re
import sys

from telethon import TelegramClient

# Telegram bot tokens look like ``<bot_id>:<35-char base64ish>``.
TOKEN_PATTERN = re.compile(r"\b\d{8,10}:[A-Za-z0-9_-]{30,}\b")

BOTFATHER = "@BotFather"

# Phrases BotFather uses for failure paths. Substring match, lowercase.
ERROR_PHRASES = (
    "sorry",
    "invalid",
    "username is already taken",
    "username is invalid",
    "you can't",
    "you cannot",
    "too many attempts",
    "please try again later",
    "use a different name",
    "occupied by",
    "i don't see",
    "i don't think",
    "doesn't exist",
)

# Phrases that indicate BotFather wants confirmation before proceeding.
CONFIRMATION_PHRASES = (
    "are you sure",
    "totally sure",
    "really want",
    "confirm",
)

# What we send back when BotFather asks for confirmation.
CONFIRMATION_REPLIES = ("Yes, I am totally sure.", "Yes")


def log_bf(msg: str) -> None:
    """Progress logging to stderr — captured by pythonBridge."""
    print(f"[botfather] {msg}", file=sys.stderr, flush=True)


def text_indicates_error(text: str) -> bool:
    lowered = text.lower()
    return any(p in lowered for p in ERROR_PHRASES)


def text_wants_confirmation(text: str) -> bool:
    lowered = text.lower()
    return any(p in lowered for p in CONFIRMATION_PHRASES)


def extract_token(text: str) -> str | None:
    match = TOKEN_PATTERN.search(text)
    return match.group(0) if match else None


async def reset_botfather(client: TelegramClient) -> None:
    """Send /cancel so any half-finished conversation does not poison ours."""
    try:
        await client.send_message(BOTFATHER, "/cancel")
        # Tiny pause so BotFather processes the cancel before our next command.
        await asyncio.sleep(0.4)
    except Exception:  # noqa: BLE001
        pass


async def drain_for_token(
    conv,
    *,
    max_messages: int = 6,
    confirm_if_asked: bool = True,
) -> tuple[str | None, str]:
    """Read up to ``max_messages`` replies from BotFather, returning the new
    token if one appears.

    BotFather sometimes splits its response across multiple messages, and
    ``/revoke`` may interpose an "Are you totally sure?" confirmation. The
    caller can disable confirmation handling for paths that should never see
    one (``/newbot``).

    Returns ``(token_or_None, last_seen_text)``.
    """
    last_text = ""
    confirmations_sent = 0
    for i in range(max_messages):
        try:
            reply = await conv.get_response()
        except asyncio.TimeoutError:
            log_bf(f"drain timeout after {i} messages")
            break

        text = reply.message or ""
        last_text = text
        log_bf(f"reply[{i}]: {text[:140]!r}")

        token = extract_token(text)
        if token:
            return token, text

        if confirm_if_asked and text_wants_confirmation(text) and confirmations_sent < 1:
            confirmations_sent += 1
            await conv.send_message(CONFIRMATION_REPLIES[0])
            log_bf("sent confirmation")
            continue

        # Hard error from BotFather — stop draining, surface the text.
        if text_indicates_error(text):
            log_bf(f"error phrase detected, stopping drain")
            break

    return None, last_text
