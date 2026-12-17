const REPO_SEGMENT = /^[A-Za-z0-9_.-]+$/;

/**
 * Accepts only `owner/name` repository slugs with exactly two safe segments.
 * Rejects URLs, extra slashes, whitespace, "." / ".." segments, and any ".."
 * sequence inside a segment.
 */
export function isValidRepo(repo: string): boolean {
  const segments = repo.split("/");
  if (segments.length !== 2) {
    return false;
  }
  return segments.every(
    (segment) =>
      REPO_SEGMENT.test(segment) &&
      segment !== "." &&
      segment !== ".." &&
      !segment.includes("..")
  );
}

/**
 * True when the Host header names a loopback host
 * (`localhost`, `127.0.0.1`, `[::1]`) with an optional numeric port.
 */
export function isLocalHost(host: string | null | undefined): boolean {
  if (typeof host !== "string") {
    return false;
  }
  const normalized = host.trim().toLowerCase();
  if (normalized.length === 0) {
    return false;
  }
  let hostname = normalized;
  if (normalized.startsWith("[")) {
    const closing = normalized.indexOf("]");
    if (closing === -1) {
      return false;
    }
    const rest = normalized.slice(closing + 1);
    if (rest.length > 0 && !/^:\d+$/.test(rest)) {
      return false;
    }
    hostname = normalized.slice(0, closing + 1);
  } else if (normalized.includes(":")) {
    const colon = normalized.indexOf(":");
    const port = normalized.slice(colon + 1);
    if (!/^\d+$/.test(port)) {
      return false;
    }
    hostname = normalized.slice(0, colon);
  }
  return (
    hostname === "localhost" ||
    hostname === "127.0.0.1" ||
    hostname === "[::1]"
  );
}
