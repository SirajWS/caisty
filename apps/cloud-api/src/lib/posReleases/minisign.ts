/**
 * POS.UPDATE.1 — structural parsing of Tauri updater (minisign) keys and signatures.
 *
 * The Cloud never verifies the installer bytes (it does not host them) and never
 * sees a private key. It only checks that a signature is well-formed and was made
 * by the key whose public half is pinned in the POS (`plugins.updater.pubkey`),
 * so a release signed with a wrong or test key is rejected before any register
 * would refuse it. The cryptographic verification happens on the device.
 *
 * Formats (as produced by `tauri signer`):
 * - pubkey: base64 of "untrusted comment: …\n" + base64("Ed" + keyId[8] + publicKey[32])
 * - signature (.sig): base64 of
 *   "untrusted comment: …\n" + base64("ED"|"Ed" + keyId[8] + sig[64]) + "\n" +
 *   "trusted comment: …\n" + base64(globalSig[64])
 */

const B64 = /^[A-Za-z0-9+/]+={0,2}$/;
export const MAX_SIGNATURE_LENGTH = 4096;

function strictBase64(raw: string): Buffer | null {
  const s = raw.trim();
  if (!s || s.length % 4 !== 0 || !B64.test(s)) return null;
  return Buffer.from(s, "base64");
}

/** Minisign key ids are shown as the little-endian u64 in upper-case hex. */
function keyIdHex(bytes: Buffer): string {
  return Buffer.from(bytes).reverse().toString("hex").toUpperCase();
}

function lines(text: string): string[] {
  return text.replace(/\r\n/g, "\n").split("\n").filter((l) => l.length > 0);
}

export type ParsedMinisignPublicKey = { keyId: string };
export type ParsedMinisignSignature = { keyId: string; algorithm: "ED" | "Ed"; trustedComment: string };

export function parseTauriPublicKey(raw: unknown): ParsedMinisignPublicKey | null {
  if (typeof raw !== "string" || raw.length > MAX_SIGNATURE_LENGTH) return null;
  const outer = strictBase64(raw);
  if (!outer) return null;
  const ls = lines(outer.toString("utf8"));
  if (ls.length < 2 || !ls[0].startsWith("untrusted comment:")) return null;
  const key = strictBase64(ls[1]);
  if (!key || key.length !== 42 || key.subarray(0, 2).toString("latin1") !== "Ed") return null;
  return { keyId: keyIdHex(key.subarray(2, 10)) };
}

export function parseTauriSignature(raw: unknown): ParsedMinisignSignature | null {
  if (typeof raw !== "string" || raw.length > MAX_SIGNATURE_LENGTH) return null;
  const outer = strictBase64(raw);
  if (!outer) return null;
  const ls = lines(outer.toString("utf8"));
  if (ls.length !== 4) return null;
  if (!ls[0].startsWith("untrusted comment:") || !ls[2].startsWith("trusted comment:")) return null;
  const sig = strictBase64(ls[1]);
  const global = strictBase64(ls[3]);
  if (!sig || sig.length !== 74 || !global || global.length !== 64) return null;
  const alg = sig.subarray(0, 2).toString("latin1");
  if (alg !== "ED" && alg !== "Ed") return null;
  return {
    keyId: keyIdHex(sig.subarray(2, 10)),
    algorithm: alg,
    trustedComment: ls[2].slice("trusted comment:".length).trim(),
  };
}
