// SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
// SPDX-License-Identifier: ISC

import {
  encodeSentinel,
  decodeSentinel,
  SentinelEnvelope,
  SentinelDecodeError,
} from "../../src/bot/services/syncedRelay/sentinel";

const SECRET = "test-secret-please-rotate";

const baseEnv: SentinelEnvelope = {
  v: 1,
  k: "relay",
  o: "botA",
  m: 12345,
  a: "Alice",
  r: 142,
  h: 0,
};

describe("sentinel", () => {
  test("encode then decode round-trips with payload", () => {
    const wire = encodeSentinel(baseEnv, "hello world", SECRET);
    const decoded = decodeSentinel(wire, [SECRET]);
    expect(decoded.envelope).toEqual(baseEnv);
    expect(decoded.payload).toBe("hello world");
  });

  test("decode rejects tampered payload (HMAC mismatch)", () => {
    const wire = encodeSentinel(baseEnv, "hello", SECRET);
    const tampered = wire.replace("hello", "EVIL");
    expect(() => decodeSentinel(tampered, [SECRET])).toThrow(SentinelDecodeError);
  });

  test("decode rejects wrong secret", () => {
    const wire = encodeSentinel(baseEnv, "hello", SECRET);
    expect(() => decodeSentinel(wire, ["other-secret"])).toThrow(SentinelDecodeError);
  });

  test("decode accepts previous secret during rotation", () => {
    const wire = encodeSentinel(baseEnv, "hi", "old-secret");
    const decoded = decodeSentinel(wire, ["new-secret", "old-secret"]);
    expect(decoded.envelope.o).toBe("botA");
  });

  test("decode rejects when no envelope present", () => {
    expect(() => decodeSentinel("just a normal message", [SECRET])).toThrow(SentinelDecodeError);
  });

  test("decode rejects hop count >= 1", () => {
    const wire = encodeSentinel({ ...baseEnv, h: 1 }, "x", SECRET);
    expect(() => decodeSentinel(wire, [SECRET])).toThrow(/hop/);
  });

  test("decode rejects unknown schema version", () => {
    const wire = encodeSentinel({ ...baseEnv, v: 2 }, "x", SECRET);
    expect(() => decodeSentinel(wire, [SECRET])).toThrow(/version/);
  });

  test("payload may be empty (e.g. sticker)", () => {
    const wire = encodeSentinel(baseEnv, "", SECRET);
    const decoded = decodeSentinel(wire, [SECRET]);
    expect(decoded.payload).toBe("");
  });
});
