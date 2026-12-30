// SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
// SPDX-License-Identifier: ISC

/**
 * Regression test: moderation command usage messages sent with parse_mode "HTML"
 * must escape angle-bracket placeholders (e.g. `<reason>`, `<alias>`, `<duration>`).
 *
 * Bug history: a mod replying to a relayed message with just `/ban` (no reason
 * text) hit the reply-no-reason guard, which sent
 *   "❌ A ban reason is required. Usage: reply to a message with `/ban <reason>`"
 * with parse_mode "HTML". Telegram rejected the message
 *   `400 Bad Request: can't parse entities: Unsupported start tag "reason"`
 * because `<reason>` was parsed as an HTML tag. The rejection rejected the
 * Promise outside the local try/catch and the global error handler replied
 * "❌ An error occurred. Please try again later."
 *
 * This test scans the handler source for string literals that pair
 * parse_mode "HTML" with unescaped `<word>` placeholders, and fails fast.
 */

import { readFileSync } from "fs";
import { join } from "path";

const ROOT = join(__dirname, "..", "..");

const FILES = [
  "src/bot/handlers/moderation/userModeration/banCommand.ts",
  "src/bot/handlers/moderation/userModeration/kickCommand.ts",
  "src/bot/handlers/moderation/userModeration/warnCommand.ts",
  "src/bot/handlers/moderation/userModeration/muteCommand.ts",
];

// Tags Telegram accepts inside HTML parse mode. Anything else inside `<...>`
// must be escaped as `&lt;...&gt;` to avoid a parse-entities error.
const VALID_TELEGRAM_TAGS = new Set([
  "b", "strong",
  "i", "em",
  "u", "ins",
  "s", "strike", "del",
  "code", "pre",
  "a",
  "tg-spoiler", "span",
  "blockquote",
  "br",
]);

// Match `<...>` where the first identifier char is a letter or `/`. Bare
// punctuation like "<3" is ignored. Captures the tag name (no attrs, no slash).
const TAG_RE = /<\/?([A-Za-z][A-Za-z0-9-]*)(?:\s[^>]*)?>/g;

function scanForBadTags(source: string, filePath: string): string[] {
  const offenders: string[] = [];
  // Walk every reply call that includes parse_mode "HTML". We approximate by
  // looking at each line: if a line is part of a reply block whose options
  // object contains parse_mode "HTML", the literal must be HTML-safe.
  const lines = source.split("\n");
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    // Skip comment-only lines so test-internal docstrings can mention the bug
    // without setting off the scanner.
    const stripped = line.replace(/\/\/.*$/, "");
    if (!stripped.includes('"') && !stripped.includes("'") && !stripped.includes("`")) continue;

    // Heuristic: a string literal on this line is HTML-mode if any of the next
    // 5 lines (or this line) contains `parse_mode: "HTML"` as part of the same
    // reply call. Reply blocks in this codebase are short.
    const window = lines.slice(i, i + 6).join("\n");
    if (!/parse_mode:\s*['"]HTML['"]/.test(window)) continue;

    let m: RegExpExecArray | null;
    TAG_RE.lastIndex = 0;
    while ((m = TAG_RE.exec(line)) !== null) {
      const tag = m[1].toLowerCase();
      if (!VALID_TELEGRAM_TAGS.has(tag)) {
        offenders.push(`${filePath}:${i + 1}  unescaped <${m[1]}>  →  ${line.trim()}`);
      }
    }
  }
  return offenders;
}

describe("moderation commands — HTML usage messages", () => {
  for (const rel of FILES) {
    it(`${rel} has no unescaped <placeholder> tags inside parse_mode HTML messages`, () => {
      const source = readFileSync(join(ROOT, rel), "utf8");
      const offenders = scanForBadTags(source, rel);
      if (offenders.length > 0) {
        throw new Error(
          `Found ${offenders.length} unescaped placeholder tag(s) in HTML messages.\n` +
            `Telegram will reject the send with "can't parse entities".\n` +
            `Replace each <placeholder> with &lt;placeholder&gt;.\n\n` +
            offenders.join("\n")
        );
      }
    });
  }
});
