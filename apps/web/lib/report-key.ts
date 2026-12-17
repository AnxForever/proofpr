/**
 * Deterministic content key for a report, used as a React `key` so UI state
 * (approval checkbox, preview, evidence dialog) resets when the report changes.
 * Uses 64-bit FNV-1a over the JSON serialization; pure and browser-safe.
 */
export function reportKey(report: unknown): string {
  const serialized = JSON.stringify(report) ?? "";
  const prime = 0x100000001b3n;
  const mask = 0xffffffffffffffffn;
  let hash = 0xcbf29ce484222325n;
  for (let index = 0; index < serialized.length; index += 1) {
    hash ^= BigInt(serialized.charCodeAt(index));
    hash = (hash * prime) & mask;
  }
  return `${serialized.length.toString(36)}-${hash.toString(16).padStart(16, "0")}`;
}
