import { execFileSync } from "node:child_process";
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { BudgetTracker } from "../src/budget.js";
import { main } from "../src/cli.js";
import { LocalGitBackend, GitBackendError } from "../src/git.js";
import { runReview } from "../src/graph.js";
import { RunJournal } from "../src/journal.js";
import { ReviewReportSchema } from "../src/schema.js";
import { ReadOnlyTools } from "../src/tools.js";
import { isTestPath } from "../src/diff.js";

const tempDirs: string[] = [];

function git(cwd: string, args: string[]): string {
  return execFileSync("git", args, {
    cwd,
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
  }).trim();
}

function createRepo(): string {
  const dir = mkdtempSync(join(tmpdir(), "proofpr-git-"));
  tempDirs.push(dir);
  git(dir, ["init", "-q"]);
  git(dir, ["config", "user.name", "ProofPR Test"]);
  git(dir, ["config", "user.email", "proofpr@example.com"]);
  git(dir, ["config", "core.autocrlf", "false"]);
  mkdirSync(join(dir, "src"), { recursive: true });
  writeFileSync(join(dir, "src", "parser.ts"), "export const x = 1;\n", "utf8");
  git(dir, ["add", "."]);
  git(dir, ["commit", "-q", "-m", "initial"]);
  mkdirSync(join(dir, "tests"), { recursive: true });
  writeFileSync(
    join(dir, "src", "parser.ts"),
    "export const x = 1;\nexport function parse() {}\n",
    "utf8"
  );
  writeFileSync(
    join(dir, "tests", "parser.test.ts"),
    "import { test } from 'vitest';\ntest('parse', () => {});\n",
    "utf8"
  );
  git(dir, ["add", "."]);
  git(dir, [
    "commit",
    "-q",
    "-m",
    "Adds tests for parser",
    "-m",
    "Adds unit tests for the parser.",
  ]);
  return dir;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) {
      rmSync(dir, { recursive: true, force: true });
    }
  }
});

describe("LocalGitBackend", () => {
  it("loads PR metadata from the head commit when title/body are omitted", () => {
    const repo = createRepo();
    const backend = new LocalGitBackend({
      repoPath: repo,
      baseRef: "HEAD~1",
      headRef: "HEAD",
    });
    const pr = backend.getPr();
    expect(pr.title).toBe("Adds tests for parser");
    expect(pr.body).toContain("Adds unit tests for the parser.");
    expect(pr.baseSha).not.toBe(pr.headSha);
  });

  it("parses changed files and reads files at the head commit", () => {
    const repo = createRepo();
    const backend = new LocalGitBackend({
      repoPath: repo,
      baseRef: "HEAD~1",
      headRef: "HEAD",
    });
    const changed = backend.getChangedFiles();
    expect(changed.map((file) => file.path).sort()).toEqual([
      "src/parser.ts",
      "tests/parser.test.ts",
    ]);
    expect(changed.some((file) => isTestPath(file.path))).toBe(true);
    expect(backend.readFile("src/parser.ts")).toContain("export function parse()");
    expect(backend.fileExists("tests/parser.test.ts")).toBe(true);
    expect(backend.fileExists("src/missing.ts")).toBe(false);
    expect(backend.readCiSummary()).toBeNull();
  });

  it("supports explicit title/body overrides and prUrl", () => {
    const repo = createRepo();
    const backend = new LocalGitBackend({
      repoPath: repo,
      baseRef: "HEAD~1",
      headRef: "HEAD",
      title: "Custom title",
      body: "Custom body",
      prUrl: "https://example.com/pr/1",
    });
    expect(backend.getPr()).toMatchObject({
      title: "Custom title",
      body: "Custom body",
      prUrl: "https://example.com/pr/1",
    });
  });

  it("throws GitBackendError for invalid repository or refs", () => {
    const repo = createRepo();
    expect(
      () =>
        new LocalGitBackend({
          repoPath: join(repo, "missing-dir"),
          baseRef: "HEAD~1",
          headRef: "HEAD",
        })
    ).toThrow(GitBackendError);

    expect(
      () =>
        new LocalGitBackend({
          repoPath: repo,
          baseRef: "does-not-exist",
          headRef: "HEAD",
        })
    ).toThrow(GitBackendError);
  });

  it("runs the full offline state machine against a real git diff", async () => {
    const repo = createRepo();
    const backend = new LocalGitBackend({
      repoPath: repo,
      baseRef: "HEAD~1",
      headRef: "HEAD",
      title: "Adds tests for parser",
      body: "",
    });
    const journal = new RunJournal();
    const tools = new ReadOnlyTools(backend, journal);
    const report = await runReview({
      tools,
      budget: new BudgetTracker(),
    });
    expect(report.summary).toEqual({
      total: 1,
      supported: 1,
      contradicted: 0,
      insufficient: 0,
    });
    expect(report.claims[0]?.evidence[0]?.path).toBe("tests/parser.test.ts");
    expect(report.budget.modelCalls).toBe(0);
  });
});

describe("CLI against a real git repository", () => {
  it("prints a valid JSON report to stdout", async () => {
    const repo = createRepo();
    let out = "";
    let err = "";
    const code = await main(
      [
        "review",
        "--repo",
        repo,
        "--base",
        "HEAD~1",
        "--head",
        "HEAD",
        "--title",
        "Adds tests for parser",
        "--body",
        "",
        "--format",
        "json",
      ],
      {
        stdout: (text) => {
          out += text;
        },
        stderr: (text) => {
          err += text;
        },
      }
    );
    expect(code).toBe(0);
    expect(err).toBe("");
    const parsed: unknown = JSON.parse(out);
    const validated = ReviewReportSchema.parse(parsed);
    expect(validated.summary.supported).toBe(1);
  });

  it("writes Markdown output to a file with --out", async () => {
    const repo = createRepo();
    const outPath = join(repo, "report.md");
    let err = "";
    const code = await main(
      [
        "review",
        "--repo",
        repo,
        "--base",
        "HEAD~1",
        "--head",
        "HEAD",
        "--title",
        "Adds tests for parser",
        "--body",
        "",
        "--out",
        outPath,
      ],
      {
        stdout: () => {},
        stderr: (text) => {
          err += text;
        },
      }
    );
    expect(code).toBe(0);
    expect(err).toBe("");
    const reportText = readFileSync(outPath, "utf8");
    expect(reportText).toContain("# ProofPR Review Report");
    expect(reportText).toContain("tests/parser.test.ts");
  });
});
