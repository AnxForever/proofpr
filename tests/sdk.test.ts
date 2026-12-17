import { execFileSync } from "node:child_process";
import {
  mkdirSync,
  mkdtempSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  extractClaimsFromText,
  formatReviewReport,
  reviewClaim,
  reviewPullRequest,
} from "../src/sdk.js";

const tempDirs: string[] = [];

function git(cwd: string, args: string[]): string {
  return execFileSync("git", args, {
    cwd,
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
  }).trim();
}

function createRepo(): string {
  const dir = mkdtempSync(join(tmpdir(), "proofpr-sdk-"));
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

describe("ProofPR SDK", () => {
  it("reviews a local PR-like diff and returns a validated report", async () => {
    const repo = createRepo();
    const report = await reviewPullRequest({
      repoPath: repo,
      baseRef: "HEAD~1",
      headRef: "HEAD",
    });
    expect(report.input.title).toBe("Adds tests for parser");
    expect(report.summary.total).toBe(2);
    expect(report.claims[0]?.kind).toBe("adds_tests");
    expect(report.claims[0]?.status).toBe("supported");
    expect(report.budget.modelCalls).toBe(0);
  });

  it("verifies a single explicit claim against the diff", async () => {
    const repo = createRepo();
    const report = await reviewClaim({
      repoPath: repo,
      baseRef: "HEAD~1",
      headRef: "HEAD",
      quote: "Adds tests for parser",
    });
    expect(report.summary.total).toBe(1);
    expect(report.claims[0]?.quote).toBe("Adds tests for parser");
    expect(report.claims[0]?.status).toBe("supported");
  });

  it("extracts claim drafts from title/body text without a repository", () => {
    const claims = extractClaimsFromText({
      title: "Adds tests for parser",
      body: "Updates docs for the parser.\nRefactors helper cleanup.",
    });
    expect(claims.map((claim) => claim.kind)).toEqual([
      "adds_tests",
      "updates_docs",
      "refactor_only",
    ]);
  });

  it("rejects invalid maxClaims and missing model configuration", async () => {
    const repo = createRepo();
    await expect(
      reviewPullRequest({
        repoPath: repo,
        baseRef: "HEAD~1",
        headRef: "HEAD",
        maxClaims: 0,
      })
    ).rejects.toThrow("maxClaims must be an integer in 1..100");

    await expect(
      reviewPullRequest({
        repoPath: repo,
        baseRef: "HEAD~1",
        headRef: "HEAD",
        withModel: true,
        env: {},
      })
    ).rejects.toThrow("withModel requires PROOFPR_LLM_API_KEY or DEEPSEEK_API_KEY");
  });

  it("formats reports as JSON and Markdown", async () => {
    const repo = createRepo();
    const report = await reviewPullRequest({
      repoPath: repo,
      baseRef: "HEAD~1",
      headRef: "HEAD",
    });
    expect(JSON.parse(formatReviewReport(report, "json")).summary.total).toBe(2);
    expect(formatReviewReport(report, "markdown")).toContain("# ProofPR Review Report");
  });
});
