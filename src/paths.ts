/**
 * Repository path safety and line helpers.
 *
 * PR content is untrusted input. Every path that reaches local git or the
 * read-only tools must be relative, POSIX-style, and free of traversal.
 */
export function isSafeRepoPath(path: string): boolean {
  if (!path || path.includes("\\") || path.includes("\0")) {
    return false;
  }
  if (path.startsWith("/") || /^[A-Za-z]:/.test(path)) {
    return false;
  }
  const segments = path.split("/");
  return segments.every(
    (segment) => segment.length > 0 && segment !== "." && segment !== ".."
  );
}

export function assertSafeRepoPath(path: string): string {
  if (!isSafeRepoPath(path)) {
    throw new Error(`unsafe repository path: ${JSON.stringify(path)}`);
  }
  return path;
}

/**
 * Splits file content into 1-based-addressable logical lines.
 * A trailing newline does not create an extra empty line.
 */
export function splitFileLines(content: string): string[] {
  if (content.length === 0) {
    return [];
  }
  const lines = content.split(/\r\n|\n|\r/);
  if (lines[lines.length - 1] === "") {
    lines.pop();
  }
  return lines;
}

export function firstNonEmptyLine(lines: string[]): number | null {
  for (let index = 0; index < lines.length; index += 1) {
    if (lines[index]?.trim()) {
      return index + 1;
    }
  }
  return null;
}
