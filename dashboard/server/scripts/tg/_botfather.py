"""Shared BotFather primitives (token regex, error phrase detection)."""

from __future__ import annotations

import re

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
)


def text_indicates_error(text: str) -> bool:
    lowered = text.lower()
    return any(p in lowered for p in ERROR_PHRASES)


def extract_token(text: str) -> str | None:
    match = TOKEN_PATTERN.search(text)
    return match.group(0) if match else None


async def reset_botfather(client: TelegramClient) -> None:
    """Send /cancel so any half-finished conversation does not poison ours."""
    try:
        await client.send_message(BOTFATHER, "/cancel")
    except Exception:  # noqa: BLE001
        pass
