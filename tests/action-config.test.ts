import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

const ROOT = resolve(import.meta.dirname, "..");
const ACTION_YML = readFileSync(resolve(ROOT, "action.yml"), "utf8");
const WORKFLOW_YML = readFileSync(
  resolve(ROOT, ".github/workflows/proofpr.yml"),
  "utf8"
);

const PINNED = {
  checkout: "11d5960a326750d5838078e36cf38b85af677262",
  setupNode: "49933ea5288caeca8642d1e84afbd3f7d6820020",
  pnpmSetup: "b906affcce14559ad1aafd4ab0e942779e9f58b1",
  uploadArtifact: "ea165f8d65b6e75b540449e92b4886f43607fa02",
} as const;

interface InputDef {
  description: string;
  required: string;
  default?: string;
}

function parseActionInputs(text: string): Map<string, InputDef> {
  const inputs = new Map<string, InputDef>();
  const lines = text.split(/\r?\n/);
  const start = lines.findIndex((line) => /^inputs:\s*$/.test(line));
  expect(start).toBeGreaterThanOrEqual(0);
  let current: InputDef | undefined;
  for (let i = start + 1; i < lines.length; i += 1) {
    const line = lines[i]!;
    if (line.trim() === "" || line.trimStart().startsWith("#")) continue;
    if (!line.startsWith(" ")) break;
    const keyMatch = /^  ([a-z0-9-]+):\s*$/.exec(line);
    if (keyMatch) {
      current = { description: "", required: "" };
      inputs.set(keyMatch[1]!, current);
      continue;
    }
    const propMatch = /^    ([a-z-]+):\s*(.*)$/.exec(line);
    if (propMatch && current) {
      const value = propMatch[2]!.replace(/^"(.*)"$/, "$1");
      if (propMatch[1] === "description") current.description = value;
      else if (propMatch[1] === "required") current.required = value;
      else if (propMatch[1] === "default") current.default = value;
    }
  }
  return inputs;
}

function parsePermissions(text: string): Record<string, string> {
  const lines = text.split(/\r?\n/);
  const start = lines.findIndex((line) => /^permissions:\s*$/.test(line));
  expect(start).toBeGreaterThanOrEqual(0);
  const permissions: Record<string, string> = {};
  for (let i = start + 1; i < lines.length; i += 1) {
    const line = lines[i]!;
    if (line.trim() === "") continue;
    const match = /^  ([a-z-]+):\s*(\S+)\s*$/.exec(line);
    if (!match) break;
    permissions[match[1]!] = match[2]!;
  }
  return permissions;
}

function extractSteps(text: string): string[] {
  const lines = text.split(/\r?\n/);
  const starts: number[] = [];
  for (let i = 0; i < lines.length; i += 1) {
    if (/^\s{6}- /.test(lines[i]!)) starts.push(i);
  }
  return starts.map((start, index) => {
    const end = starts[index + 1] ?? lines.length;
    return lines.slice(start, end).join("\n");
  });
}

function findStep(text: string, pattern: RegExp): string {
  const matches = extractSteps(text).filter((step) => pattern.test(step));
  expect(matches.length, `steps matching ${pattern}`).toBeGreaterThan(0);
  return matches[0]!;
}

function findSteps(text: string, pattern: RegExp): string[] {
  return extractSteps(text).filter((step) => pattern.test(step));
}

function assertNoWriteOrCommentSurface(text: string): void {
  expect(text).not.toMatch(/github\.token/i);
  expect(text).not.toMatch(/secrets\./i);
  expect(text).not.toMatch(/\bGITHUB_TOKEN\b/);
  expect(text).not.toMatch(/\bGH_TOKEN\b/);
  expect(text).not.toMatch(/pull-requests:\s*write/);
  expect(text).not.toMatch(/issues:\s*write/);
  expect(text).not.toMatch(/\bgh\s+pr\s+comment\b/);
  expect(text).not.toMatch(/createComment/i);
  expect(text).not.toMatch(/createReview/i);
  expect(text).not.toMatch(/api\.github\.com/i);
}

function assertPinnedActions(text: string): void {
  expect(text).not.toMatch(/@v\d+\b/);
  expect(text).not.toMatch(/uses:\s*[^\s@]+@(main|master|HEAD)\b/);
}

describe("action.yml", () => {
  it("defines a composite action named ProofPR", () => {
    expect(ACTION_YML).toMatch(/^name:\s*ProofPR\s*$/m);
    expect(ACTION_YML).toMatch(/^runs:\s*$/m);
    expect(ACTION_YML).toMatch(/^\s+using:\s*composite\s*$/m);
  });

  it("declares the expected inputs and defaults", () => {
    const inputs = parseActionInputs(ACTION_YML);
    expect([...inputs.keys()].sort()).toEqual([
      "base-ref",
      "body",
      "format",
      "head-ref",
      "out",
      "pr-url",
      "repo-path",
      "title",
      "with-model",
    ]);
    expect(inputs.get("base-ref")?.required).toBe("true");
    expect(inputs.get("head-ref")?.required).toBe("true");
    expect(inputs.get("repo-path")?.default).toBe(".");
    expect(inputs.get("title")?.default).toBe("");
    expect(inputs.get("body")?.default).toBe("");
    expect(inputs.get("pr-url")?.default).toBe("");
    expect(inputs.get("format")?.default).toBe("markdown");
    expect(inputs.get("out")?.default).toBe("proofpr-report.md");
    expect(inputs.get("with-model")?.default).toBe("false");
  });

  it("pins setup-pnpm and setup-node to commit SHAs", () => {
    assertPinnedActions(ACTION_YML);
    expect(ACTION_YML).toMatch(
      new RegExp(`uses:\\s*pnpm/action-setup@${PINNED.pnpmSetup}\\s+# v4`)
    );
    expect(ACTION_YML).toMatch(
      new RegExp(`uses:\\s*actions/setup-node@${PINNED.setupNode}\\s+# v4`)
    );
  });

  it("sets up pnpm, Node 22, and builds ProofPR in the action path", () => {
    expect(ACTION_YML).toMatch(/version:\s*10\b/);
    expect(ACTION_YML).toMatch(/node-version:\s*22\b/);
    expect(ACTION_YML).toMatch(
      /cache-dependency-path:\s*\$\{\{\s*github\.action_path\s*\}\}\/pnpm-lock\.yaml/
    );
    expect(ACTION_YML).toMatch(/pnpm install --frozen-lockfile/);
    expect(ACTION_YML).toMatch(/pnpm build/);
    expect(ACTION_YML).toMatch(/cd "\$GITHUB_ACTION_PATH"/);
    expect(ACTION_YML).toMatch(
      /node "\$GITHUB_ACTION_PATH\/dist\/cli\.js"/
    );
  });

  it("maps inputs through environment variables to CLI flags", () => {
    const expectations: Array<[string, string]> = [
      ["PROOFPR_REPO_PATH", "--repo"],
      ["PROOFPR_BASE_REF", "--base"],
      ["PROOFPR_HEAD_REF", "--head"],
      ["PROOFPR_TITLE", "--title"],
      ["PROOFPR_BODY", "--body"],
      ["PROOFPR_PR_URL", "--pr-url"],
      ["PROOFPR_FORMAT", "--format"],
      ["PROOFPR_OUT", "--out"],
    ];
    for (const [envName, flag] of expectations) {
      expect(ACTION_YML).toMatch(
        new RegExp(`${flag}\\s+"\\$${envName}"`)
      );
    }
    expect(ACTION_YML).toMatch(/review\s*\n/);
  });

  it("passes --with-model only when the input is exactly true", () => {
    const guard =
      /if \[\[ "\$PROOFPR_WITH_MODEL" == "true" \]\]; then\s*\n\s*args\+=\(--with-model\)\s*\n\s*fi/;
    expect(ACTION_YML).toMatch(guard);
    expect(ACTION_YML.match(/--with-model/g)?.length).toBe(1);
  });

  it("never references write tokens or comment APIs", () => {
    assertNoWriteOrCommentSurface(ACTION_YML);
    expect(ACTION_YML).not.toMatch(/^permissions:/m);
  });
});

describe(".github/workflows/proofpr.yml", () => {
  it("runs on pull_request_target open/sync/reopen/edit", () => {
    expect(WORKFLOW_YML).toMatch(/^on:\s*\n\s+pull_request_target:\s*\n/m);
    expect(WORKFLOW_YML).not.toMatch(/^\s+pull_request:\s*$/m);
    const types = /types:\s*\[([^\]]+)\]/.exec(WORKFLOW_YML)?.[1] ?? "";
    const list = types.split(",").map((value) => value.trim());
    expect(list.sort()).toEqual([
      "edited",
      "opened",
      "reopened",
      "synchronize",
    ]);
  });

  it("declares explicit read-only permissions", () => {
    const permissions = parsePermissions(WORKFLOW_YML);
    expect(permissions).toEqual({
      contents: "read",
      "pull-requests": "read",
    });
    expect(WORKFLOW_YML).not.toMatch(/:\s*write\b/);
  });

  it("limits concurrency per PR and keeps the job bounded", () => {
    expect(WORKFLOW_YML).toMatch(
      /group:.*github\.event\.pull_request\.number/
    );
    expect(WORKFLOW_YML).toMatch(/cancel-in-progress:\s*true/);
    const timeout = Number(
      /timeout-minutes:\s*(\d+)/.exec(WORKFLOW_YML)?.[1]
    );
    expect(timeout).toBeGreaterThan(0);
    expect(timeout).toBeLessThanOrEqual(20);
  });

  it("pins all third-party actions to commit SHAs", () => {
    assertPinnedActions(WORKFLOW_YML);
    expect(WORKFLOW_YML).toMatch(
      new RegExp(`actions/checkout@${PINNED.checkout}\\s+# v4`)
    );
    expect(WORKFLOW_YML).toMatch(
      new RegExp(`actions/upload-artifact@${PINNED.uploadArtifact}\\s+# v4`)
    );
  });

  it("checks out trusted base and PR head separately without credentials", () => {
    const checkouts = findSteps(
      WORKFLOW_YML,
      new RegExp(`uses:\\s*actions/checkout@${PINNED.checkout}`)
    );
    expect(checkouts).toHaveLength(2);
    const trusted = findStep(WORKFLOW_YML, /^\s+path:\s*trusted\s*$/m);
    const prHead = findStep(WORKFLOW_YML, /^\s+path:\s*pr-head\s*$/m);
    expect(trusted).toMatch(
      /ref:\s*\$\{\{\s*github\.event\.pull_request\.base\.sha\s*\}\}/
    );
    expect(prHead).toMatch(
      /ref:\s*\$\{\{\s*github\.event\.pull_request\.head\.sha\s*\}\}/
    );
    for (const checkout of [trusted, prHead]) {
      expect(checkout).toMatch(/fetch-depth:\s*0\b/);
      expect(checkout).toMatch(/persist-credentials:\s*false\b/);
    }
    expect(prHead).toMatch(/allow-unsafe-pr-checkout:\s*true\b/);
    expect(trusted).not.toMatch(/allow-unsafe-pr-checkout/);
  });

  it("ensures the base commit exists in pr-head from local trusted data", () => {
    const step = findStep(WORKFLOW_YML, /git -C pr-head/);
    expect(step).toMatch(
      /BASE_SHA:\s*\$\{\{\s*github\.event\.pull_request\.base\.sha\s*\}\}/
    );
    expect(step).toMatch(
      /git -C pr-head cat-file -e "\$BASE_SHA\^\{commit\}"/
    );
    expect(step).toMatch(
      /git -C pr-head fetch --no-tags "\$GITHUB_WORKSPACE\/trusted" "\$BASE_SHA"/
    );
    expect(step).not.toMatch(/fetch[^\n]*\borigin\b/);
    expect(step).not.toMatch(/\btoken\b/i);
  });

  it("calls the trusted local action with pr-head as data and no token", () => {
    const step = findStep(WORKFLOW_YML, /^\s+uses:\s*\.\/trusted\s*$/m);
    expect(step).toMatch(/repo-path:\s*pr-head\s*$/m);
    expect(step).toMatch(
      /base-ref:\s*\$\{\{\s*github\.event\.pull_request\.base\.sha\s*\}\}/
    );
    expect(step).toMatch(
      /head-ref:\s*\$\{\{\s*github\.event\.pull_request\.head\.sha\s*\}\}/
    );
    expect(step).toMatch(
      /title:\s*\$\{\{\s*github\.event\.pull_request\.title\s*\}\}/
    );
    expect(step).toMatch(
      /body:\s*\$\{\{\s*github\.event\.pull_request\.body\s*\}\}/
    );
    expect(step).toMatch(
      /pr-url:\s*\$\{\{\s*github\.event\.pull_request\.html_url\s*\}\}/
    );
    expect(step).not.toMatch(/\btoken:/i);
    expect(step).not.toMatch(/with-model:\s*true/i);
    // Never invoke the PR-controlled checkout directly.
    expect(WORKFLOW_YML).not.toMatch(/^\s+uses:\s*\.\/\s*$/m);
    expect(WORKFLOW_YML).not.toMatch(/^\s+uses:\s*\.\/pr-head/m);
  });

  it("uploads the markdown report artifact and never appends raw markdown to the summary", () => {
    const upload = findStep(
      WORKFLOW_YML,
      new RegExp(`uses:\\s*actions/upload-artifact@${PINNED.uploadArtifact}`)
    );
    expect(upload).toMatch(/name:\s*proofpr-report\s*$/m);
    expect(upload).toMatch(/path:\s*proofpr-report\.md\s*$/m);
    expect(WORKFLOW_YML).toMatch(/out:\s*proofpr-report\.md\s*$/m);
    expect(WORKFLOW_YML).not.toMatch(/cat\s+["']?proofpr-report\.md/);
    expect(WORKFLOW_YML).not.toMatch(/proofpr-report\.md["']?\s*>>/);
    expect(WORKFLOW_YML).not.toMatch(/<\(.*proofpr-report/);
    const summarySteps = findSteps(WORKFLOW_YML, /GITHUB_STEP_SUMMARY/);
    for (const step of summarySteps) {
      expect(step).not.toMatch(/proofpr-report\.md/);
      expect(step).not.toMatch(/\$\{\{/);
    }
  });

  it("never references write tokens or comment APIs", () => {
    assertNoWriteOrCommentSurface(WORKFLOW_YML);
  });
});
