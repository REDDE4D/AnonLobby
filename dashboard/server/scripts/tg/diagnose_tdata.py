# SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
# SPDX-License-Identifier: ISC

"""Diagnose why opentele can't decrypt a tdata directory.

Usage:
    tdata-venv/bin/python server/scripts/tg/diagnose_tdata.py <tdata_path> [passcode]

Outputs verbose intermediate values so we can pinpoint a writer/reader format
mismatch (KDF, AES key/IV, msgKey, size prefix). Does NOT use opentele's
TDesktop wrapper — calls only its primitives so the broken exception
formatter doesn't swallow real errors.
"""
from __future__ import annotations

import hashlib
import struct
import sys
from pathlib import Path


def hexhead(b: bytes, n: int = 32) -> str:
    return b[:n].hex() + ("..." if len(b) > n else "")


def parse_tdf(path: Path) -> tuple[bytes, int]:
    """Return (payload, version) from a TDF-framed file."""
    raw = path.read_bytes()
    if len(raw) < 24:
        raise SystemExit(f"{path}: too small ({len(raw)} bytes)")
    if raw[0:4] != b"TDF$":
        raise SystemExit(f"{path}: bad magic {raw[0:4]!r}")
    version = struct.unpack("<I", raw[4:8])[0]
    payload = raw[8:-16]
    md5_stored = raw[-16:]
    md5_calc = hashlib.md5(payload + struct.pack("<I", len(payload)) + struct.pack("<I", version) + b"TDF$").digest()
    md5_ok = md5_stored == md5_calc
    print(f"  TDF magic ok, version={version}, payload={len(payload)} bytes, md5_ok={md5_ok}")
    return payload, version


def read_qbytes(buf: bytes, off: int) -> tuple[bytes, int]:
    if off + 4 > len(buf):
        raise SystemExit(f"qbytes: out of range at off={off}")
    n = struct.unpack(">I", buf[off:off + 4])[0]
    if n == 0xFFFFFFFF:
        return b"", off + 4  # null
    if off + 4 + n > len(buf):
        raise SystemExit(f"qbytes: declared len {n} exceeds buf at off={off}")
    return buf[off + 4:off + 4 + n], off + 4 + n


def derive_passcode_key(passcode: bytes, salt: bytes) -> bytes:
    h = hashlib.sha512()
    h.update(salt)
    h.update(passcode)
    h.update(salt)
    hash_key = h.digest()
    iters = 1 if len(passcode) == 0 else 100_000
    return hashlib.pbkdf2_hmac("sha512", hash_key, salt, iters, dklen=256)


def prepare_aes_oldmtp(msg_key: bytes, local_key: bytes, send: bool = False) -> tuple[bytes, bytes]:
    """Mirrors opentele/td/auth.py prepareAES_oldmtp."""
    x = 0 if send else 8
    sha = lambda b: hashlib.sha1(b).digest()
    a = sha(msg_key + local_key[x:x + 32])
    b = sha(local_key[x + 32:x + 48] + msg_key + local_key[x + 48:x + 64])
    c = sha(local_key[x + 64:x + 96] + msg_key)
    d = sha(msg_key + local_key[x + 96:x + 128])
    aes_key = a[0:8] + b[8:20] + c[4:16]
    aes_iv = a[8:20] + b[0:8] + c[16:20] + d[0:8]
    return aes_key, aes_iv


def aes_ige_decrypt(ct: bytes, key: bytes, iv: bytes) -> bytes:
    from cryptography.hazmat.primitives.ciphers import Cipher, algorithms, modes
    cipher = Cipher(algorithms.AES(key), modes.ECB())
    dec = cipher.decryptor()
    out = bytearray()
    prev_c = iv[0:16]
    prev_p = iv[16:32]
    for i in range(0, len(ct), 16):
        block = ct[i:i + 16]
        x = bytes(b1 ^ b2 for b1, b2 in zip(block, prev_p))
        p = dec.update(x)
        p = bytes(b1 ^ b2 for b1, b2 in zip(p, prev_c))
        out.extend(p)
        prev_c = block
        prev_p = p
    return bytes(out)


def decrypt_local(blob: bytes, local_key: bytes) -> bytes:
    n = len(blob)
    print(f"    blob size={n} (must be >16 and divisible by 16)")
    if n <= 16 or n % 16 != 0:
        raise SystemExit("    -> bad encrypted size")
    msg_key = blob[0:16]
    ct = blob[16:]
    print(f"    msgKey={msg_key.hex()}")
    aes_key, aes_iv = prepare_aes_oldmtp(msg_key, local_key, send=False)
    print(f"    aes_key={aes_key.hex()}")
    print(f"    aes_iv ={aes_iv.hex()}")
    pt = aes_ige_decrypt(ct, aes_key, aes_iv)
    print(f"    decrypted len={len(pt)}, head={hexhead(pt, 32)}")
    sha_check = hashlib.sha1(pt).digest()[:16]
    print(f"    sha1(decrypted)[:16]={sha_check.hex()} (expect == msgKey)")
    print(f"    msgKey verify: {'MATCH' if sha_check == msg_key else 'MISMATCH'}")
    full_len = n - 16
    data_len = struct.unpack("<I", pt[0:4])[0]
    print(f"    fullLen={full_len}, dataLen(LE u32)={data_len}")
    if data_len > len(pt) or data_len <= full_len - 16 or data_len < 4:
        raise SystemExit(f"    -> opentele's TDataBadDecryptedDataSize check would fail "
                         f"(dataLen={data_len}, decrypted.size={len(pt)}, fullLen={full_len})")
    content = pt[4:data_len]
    print(f"    content len={len(content)}")
    return content


def main() -> None:
    if len(sys.argv) < 2:
        print("usage: diagnose_tdata.py <tdata_path> [passcode]", file=sys.stderr)
        sys.exit(2)
    tdata = Path(sys.argv[1]).resolve()
    passcode = sys.argv[2].encode("utf-8") if len(sys.argv) > 2 else b""

    print(f"[diagnose] tdata path: {tdata}")
    print(f"[diagnose] tdata exists: {tdata.exists()}, is_dir: {tdata.is_dir()}")
    print(f"[diagnose] passcode: {'<empty>' if passcode == b'' else f'{len(passcode)} bytes'}")
    print()
    print("[diagnose] directory tree:")
    for p in sorted(tdata.rglob("*")):
        rel = p.relative_to(tdata)
        try:
            sz = p.stat().st_size if p.is_file() else "(dir)"
        except OSError:
            sz = "?"
        print(f"  {rel}  {sz}")
    print()

    key_datas = tdata / "key_datas"
    if not key_datas.is_file():
        raise SystemExit(f"missing {key_datas} — wrong path or extraction layout")

    print(f"[diagnose] reading {key_datas.name}")
    payload, version = parse_tdf(key_datas)
    salt, off = read_qbytes(payload, 0)
    key_enc, off = read_qbytes(payload, off)
    info_enc, off = read_qbytes(payload, off)
    print(f"  salt        len={len(salt)} {hexhead(salt)}")
    print(f"  keyEncrypted len={len(key_enc)} {hexhead(key_enc)}")
    print(f"  infoEncrypted len={len(info_enc)} {hexhead(info_enc)}")
    print(f"  trailing bytes after info: {len(payload) - off}")
    print()

    print("[diagnose] derive passcode key")
    pcode_key = derive_passcode_key(passcode, salt)
    print(f"  passcode_key head={hexhead(pcode_key)}")
    print()

    print("[diagnose] decrypt keyEncrypted with passcode_key")
    try:
        local_key = decrypt_local(key_enc, pcode_key)
    except SystemExit as e:
        print(str(e))
        print()
        print("[diagnose] FAIL: this is the failure point opentele hits.")
        print("  -> If msgKey verify == MISMATCH, the writer's encrypt_local does not")
        print("     produce a valid msgKey for opentele to decrypt with. Check that")
        print("     the writer hashes the *padded* plaintext (after zero-padding) and")
        print("     uses derive_aes_key_iv with x=8 (send=False).")
        print("  -> If msgKey MATCH but dataLen check fails, the size prefix is wrong.")
        print("     It must be little-endian u32 with value = 4 + len(content).")
        sys.exit(1)
    print(f"  local_key len={len(local_key)} head={hexhead(local_key)}")
    print()

    print("[diagnose] decrypt infoEncrypted with local_key")
    try:
        info = decrypt_local(info_enc, local_key)
        print(f"  info len={len(info)} head={hexhead(info)}")
    except SystemExit as e:
        print(str(e))
        print("  -> info decrypt failed; encrypt_local output is incompatible with opentele.")
        sys.exit(1)

    print()
    print("[diagnose] OK — both layers decrypted. Writer↔opentele primitive parity confirmed.")
    print("  If opentele still fails on this same tdata, the discrepancy is in opentele's")
    print("  higher-level loader (file naming, additional D877F783D5D3EF8C/* files, etc.).")


if __name__ == "__main__":
    main()
