import { execFileSync } from "node:child_process";
import { existsSync, statSync } from "node:fs";
import { resolve } from "node:path";
import { parseUnifiedDiff, type ChangedFile } from "./diff.js";
import { assertSafeRepoPath } from "./paths.js";
import type { PrMeta, RepositoryBackend } from "./tools.js";

export class GitBackendError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "GitBackendError";
  }
}

export interface LocalGitOptions {
  repoPath: string;
  baseRef: string;
  headRef: string;
  /** When omitted, the head commit's subject is used. */
  title?: string;
  /** When omitted, the head commit's body is used. */
  body?: string;
  prUrl?: string;
  /** Guard against runaway diffs; default 16 MiB. */
  maxBufferBytes?: number;
}

function errorDetail(error: unknown): string {
  if (typeof error === "object" && error !== null && "stderr" in error) {
    const stderr = error.stderr;
    if (typeof stderr === "string" && stderr.trim()) {
      return stderr.trim();
    }
  }
  if (error instanceof Error) {
    return error.message;
  }
  return String(error);
}

function runGit(
  cwd: string,
  args: string[],
  maxBuffer: number,
  trim: boolean
): string {
  try {
    const output = execFileSync("git", args, {
      cwd,
      encoding: "utf8",
      maxBuffer,
      stdio: ["ignore", "pipe", "pipe"],
    });
    return trim ? output.trim() : output;
  } catch (error) {
    throw new GitBackendError(errorDetail(error) || "git command failed");
  }
}

export class LocalGitBackend implements RepositoryBackend {
  private readonly meta: PrMeta;
  private readonly changedFiles: ChangedFile[];
  private readonly repoRoot: string;

  constructor(options: LocalGitOptions) {
    const repoPath = resolve(options.repoPath);
    if (!existsSync(repoPath) || !statSync(repoPath).isDirectory()) {
      throw new GitBackendError(`repository path does not exist: ${options.repoPath}`);
    }

    const maxBuffer = options.maxBufferBytes ?? 16 * 1024 * 1024;
    const repoRoot = runGit(repoPath, ["rev-parse", "--show-toplevel"], maxBuffer, true);
    const baseSha = runGit(
      repoRoot,
      ["rev-parse", "--verify", `${options.baseRef}^{commit}`],
      maxBuffer,
      true
    );
    const headSha = runGit(
      repoRoot,
      ["rev-parse", "--verify", `${options.headRef}^{commit}`],
      maxBuffer,
      true
    );

    const title =
      options.title ??
      runGit(repoRoot, ["show", "-s", "--format=%s", headSha], maxBuffer, true);
    const body =
      options.body ??
      runGit(repoRoot, ["show", "-s", "--format=%b", headSha], maxBuffer, true);

    const diffText = runGit(
      repoRoot,
      [
        "-c",
        "core.quotePath=false",
        "diff",
        "--no-ext-diff",
        "--no-color",
        "--unified=0",
        "--find-renames",
        baseSha,
        headSha,
      ],
      maxBuffer,
      false
    );

    this.meta = {
      title,
      body,
      baseSha,
      headSha,
      ...(options.prUrl ? { prUrl: options.prUrl } : {}),
    };
    this.changedFiles = parseUnifiedDiff(diffText);
    this.repoRoot = repoRoot;
  }

  getPr(): PrMeta {
    return this.meta;
  }

  getChangedFiles(): ChangedFile[] {
    return this.changedFiles;
  }

  readFile(path: string): string {
    assertSafeRepoPath(path);
    const content = runGit(
      this.repoRoot,
      ["show", `${this.meta.headSha}:${path}`],
      16 * 1024 * 1024,
      false
    );
    if (content.includes("\0")) {
      throw new GitBackendError(`binary file cannot be cited as text: ${path}`);
    }
    return content;
  }

  fileExists(path: string): boolean {
    assertSafeRepoPath(path);
    try {
      runGit(
        this.repoRoot,
        ["cat-file", "-e", `${this.meta.headSha}:${path}`],
        1024 * 1024,
        true
      );
      return true;
    } catch {
      return false;
    }
  }

  readCiSummary(): string | null {
    return null;
  }
}
