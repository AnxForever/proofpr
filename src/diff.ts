/**
 * Unified diff parser (P1).
 *
 * Git is invoked with `--unified=0` and `core.quotePath=false`; the parser
 * still tolerates regular context lines so tests and other producers can feed
 * standard unified diffs. Only added/removed lines and their 1-based line
 * numbers are kept; raw patch text is not retained in reports.
 */

export type ChangedFileStatus =
  | "added"
  | "modified"
  | "deleted"
  | "renamed"
  | "copied"
  | "unknown";

export interface AddedLine {
  line: number;
  content: string;
}

export interface RemovedLine {
  line: number;
  content: string;
}

export interface ChangedFile {
  path: string;
  oldPath?: string;
  status: ChangedFileStatus;
  binary: boolean;
  addedLines: AddedLine[];
  removedLines: RemovedLine[];
}

interface MutableChangedFile extends ChangedFile {}

const HUNK_HEADER = /^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@/;

function parseGitPathField(
  value: string,
  side: "a" | "b"
): string | null {
  let field = value.trim();
  if (field === "/dev/null") {
    return null;
  }
  if (field.startsWith('"') && field.endsWith('"')) {
    try {
      field = JSON.parse(field) as string;
    } catch {
      // Keep the raw field if it is not valid JSON quoting.
    }
  }
  const prefix = `${side}/`;
  if (field.startsWith(prefix)) {
    return field.slice(prefix.length);
  }
  return field;
}

function createFromDiffHeader(line: string): MutableChangedFile {
  const rest = line.slice("diff --git ".length);
  const match = /^a\/(.+?) b\/(.+)$/.exec(rest);
  return {
    path: match?.[2] ?? "",
    oldPath: match?.[1],
    status: "modified",
    binary: false,
    addedLines: [],
    removedLines: [],
  };
}

function createEmptyFile(): MutableChangedFile {
  return {
    path: "",
    status: "modified",
    binary: false,
    addedLines: [],
    removedLines: [],
  };
}

export function parseUnifiedDiff(diffText: string): ChangedFile[] {
  if (!diffText.trim()) {
    return [];
  }

  const files: ChangedFile[] = [];
  let current: MutableChangedFile | null = null;
  let inHunk = false;
  let oldLine = 0;
  let newLine = 0;

  const finishCurrent = (): void => {
    if (!current) {
      return;
    }
    if (current.path) {
      files.push(current);
    }
    current = null;
    inHunk = false;
  };

  const startHunk = (line: string): boolean => {
    const match = HUNK_HEADER.exec(line);
    if (!match || !current) {
      return false;
    }
    oldLine = Number.parseInt(match[1] ?? "0", 10);
    newLine = Number.parseInt(match[3] ?? "0", 10);
    inHunk = true;
    return true;
  };

  const lines = diffText.split(/\r?\n/);
  for (const line of lines) {
    if (line.startsWith("diff --git ")) {
      finishCurrent();
      current = createFromDiffHeader(line);
      continue;
    }

    if (!current && (line.startsWith("--- ") || line.startsWith("+++ ") || line.startsWith("@@"))) {
      current = createEmptyFile();
    }
    if (!current) {
      continue;
    }

    if (!inHunk) {
      if (line.startsWith("new file mode ")) {
        current.status = "added";
      } else if (line.startsWith("deleted file mode ")) {
        current.status = "deleted";
      } else if (line.startsWith("rename from ")) {
        current.oldPath = line.slice("rename from ".length);
        current.status = "renamed";
      } else if (line.startsWith("rename to ")) {
        current.path = line.slice("rename to ".length);
        current.status = "renamed";
      } else if (line.startsWith("copy from ")) {
        current.oldPath = line.slice("copy from ".length);
        current.status = "copied";
      } else if (line.startsWith("copy to ")) {
        current.path = line.slice("copy to ".length);
        current.status = "copied";
      } else if (
        line.startsWith("Binary files ") ||
        line.startsWith("GIT binary patch")
      ) {
        current.binary = true;
      } else if (line.startsWith("--- ")) {
        const parsed = parseGitPathField(line.slice(4), "a");
        if (parsed && !current.oldPath) {
          current.oldPath = parsed;
        }
      } else if (line.startsWith("+++ ")) {
        const parsed = parseGitPathField(line.slice(4), "b");
        if (parsed) {
          current.path = parsed;
        } else if (current.oldPath) {
          current.path = current.oldPath;
        }
      } else if (line.startsWith("@@")) {
        startHunk(line);
      }
      continue;
    }

    if (line.startsWith("@@")) {
      if (!startHunk(line)) {
        inHunk = false;
      }
      continue;
    }

    if (line.startsWith("+")) {
      current.addedLines.push({ line: newLine, content: line.slice(1) });
      newLine += 1;
    } else if (line.startsWith("-")) {
      current.removedLines.push({ line: oldLine, content: line.slice(1) });
      oldLine += 1;
    } else if (line.startsWith(" ")) {
      oldLine += 1;
      newLine += 1;
    } else if (line.startsWith("\\ No newline at end of file")) {
      // Metadata line: no line-number movement.
    } else if (line === "") {
      // Trailing blank split artifact; keep scanning for the next file header.
      inHunk = false;
    } else {
      inHunk = false;
    }
  }
  finishCurrent();
  return files;
}

export function isTestPath(path: string): boolean {
  const normalized = path.replace(/\\/g, "/");
  const basename = normalized.split("/").pop() ?? "";
  if (/(^|\/)(__tests__|tests?|specs?)\//i.test(normalized)) {
    return true;
  }
  if (/\.(test|spec)\.[cm]?[jt]sx?$/i.test(basename)) {
    return true;
  }
  if (/^test_.+\.py$/i.test(basename) || /_test\.(py|go|rs|rb|java|kt)$/i.test(basename)) {
    return true;
  }
  return /^Test[A-Za-z0-9_]*\.(java|kt|cs)$/.test(basename);
}

export function isDocPath(path: string): boolean {
  const normalized = path.replace(/\\/g, "/");
  const basename = normalized.split("/").pop() ?? "";
  if (/\.(md|mdx|rst|adoc)$/i.test(normalized)) {
    return true;
  }
  if (/(^|\/)docs?\//i.test(normalized)) {
    return true;
  }
  return /^(readme|changelog|contributing)(\..+)?$/i.test(basename);
}

export function isSourcePath(path: string): boolean {
  if (isTestPath(path) || isDocPath(path)) {
    return false;
  }
  return /\.(ts|tsx|js|jsx|mjs|cjs|py|go|rs|java|kt|rb|cs|php|c|cc|cpp|h|hpp|swift|scala|sh|sql|json|ya?ml|toml)$/i.test(
    path
  );
}

export function countAddedLines(files: ChangedFile[]): number {
  return files.reduce((total, file) => total + file.addedLines.length, 0);
}
