import type { AddedLine, ChangedFile, RemovedLine } from "../src/diff.js";
import type { PrMeta, RepositoryBackend } from "../src/tools.js";

export const BASE_SHA = "1111111111111111111111111111111111111111";
export const HEAD_SHA = "2222222222222222222222222222222222222222";

export function makePr(overrides: Partial<PrMeta> = {}): PrMeta {
  return {
    title: "Adds tests for parser",
    body: "Adds unit tests for the parser.",
    baseSha: BASE_SHA,
    headSha: HEAD_SHA,
    ...overrides,
  };
}

export interface ChangedFileInput {
  path: string;
  oldPath?: string;
  status?: ChangedFile["status"];
  binary?: boolean;
  addedLines?: AddedLine[];
  removedLines?: RemovedLine[];
}

export function makeChangedFile(input: ChangedFileInput): ChangedFile {
  return {
    path: input.path,
    ...(input.oldPath ? { oldPath: input.oldPath } : {}),
    status: input.status ?? "modified",
    binary: input.binary ?? false,
    addedLines: input.addedLines ?? [],
    removedLines: input.removedLines ?? [],
  };
}

export function makeAddedFile(
  path: string,
  lines: string[],
  overrides: Partial<ChangedFileInput> = {}
): ChangedFile {
  return makeChangedFile({
    path,
    status: "added",
    addedLines: lines.map((content, index) => ({ line: index + 1, content })),
    ...overrides,
  });
}

export interface FakeRepositoryOptions {
  pr?: Partial<PrMeta>;
  files?: Record<string, string>;
  changedFiles?: ChangedFile[];
  ciSummary?: string | null;
  failReadPaths?: string[];
  failChangedFiles?: boolean;
}

export class FakeRepository implements RepositoryBackend {
  readonly pr: PrMeta;
  readonly files: Record<string, string>;
  readonly changedFiles: ChangedFile[];
  readonly ciSummary: string | null;
  readonly failReadPaths: Set<string>;
  readonly failChangedFiles: boolean;
  readonly readPaths: string[] = [];

  constructor(options: FakeRepositoryOptions = {}) {
    this.pr = makePr(options.pr ?? {});
    this.files = options.files ?? {};
    this.changedFiles = options.changedFiles ?? [];
    this.ciSummary = options.ciSummary ?? null;
    this.failReadPaths = new Set(options.failReadPaths ?? []);
    this.failChangedFiles = options.failChangedFiles ?? false;
  }

  getPr(): PrMeta {
    return this.pr;
  }

  getChangedFiles(): ChangedFile[] {
    if (this.failChangedFiles) {
      throw new Error("changed files unavailable");
    }
    return this.changedFiles;
  }

  readFile(path: string): string {
    this.readPaths.push(path);
    if (this.failReadPaths.has(path)) {
      throw new Error(`cannot read ${path}`);
    }
    const content = this.files[path];
    if (content === undefined) {
      throw new Error(`file not found: ${path}`);
    }
    return content;
  }

  fileExists(path: string): boolean {
    return path in this.files;
  }

  readCiSummary(): string | null {
    return this.ciSummary;
  }
}
