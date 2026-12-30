// SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
// SPDX-License-Identifier: ISC

// tests/syncedRelay/renderFromFederatedState.test.ts
//
// Verifies that the existing formatter, given primitives, produces correct
// output when fed alias/reputation from a sentinel envelope (rather than
// from a local user row).
//
// This is the contract enforced by Task 2.2: the relay callers now read
// senderAlias / senderReputation from ctx.state.federated when present,
// then pass those primitives directly to the formatter — which is already
// source-agnostic.

import { formatTextMessage } from "../../src/utils/telegram/formatting";
import { getRankEmoji } from "../../src/bot/services/rankService";

describe("federated rendering", () => {
  test("renders alias from sentinel-supplied primitives", () => {
    // reputation=200 → Silver (🥈) per rankService thresholds
    const rankEmoji = getRankEmoji(200);
    const out = formatTextMessage(rankEmoji, "Alice", "hi");
    expect(out).toContain("Alice");
    expect(out).toContain(rankEmoji);
  });

  test("HTML-escapes alias from sentinel", () => {
    // reputation=0 → Newcomer (🔰)
    const rankEmoji = getRankEmoji(0);
    const out = formatTextMessage(rankEmoji, "<script>", "x");
    // Raw tag must not appear
    expect(out).not.toContain("<script>");
    // escapeHtml converts < → &lt; and > → &gt;
    expect(out.toLowerCase()).toContain("&lt;script&gt;");
  });
});
