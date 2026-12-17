import { describe, expect, it } from "vitest";
import { BudgetTracker, DEFAULT_BUDGET_LIMITS } from "../src/budget.js";
import {
  ReviewReportSchema,
  summarizeClaims,
  type Claim,
  type ReviewReport,
} from "../src/schema.js";
import { renderJson, renderMarkdown, renderReport } from "../src/report.js";
import { BASE_SHA, HEAD_SHA } from "./helpers.js";

describe("BudgetTracker", () => {
  it("starts with the frozen defaults", () => {
    const tracker = new BudgetTracker();
    expect(tracker.snapshot()).toEqual({
      modelCalls: 0,
      maxModelCalls: 8,
      tokensUsed: 0,
      maxTokens: 30_000,
      reflectionCount: 0,
      maxReflections: 1,
      exhausted: false,
    });
    expect(DEFAULT_BUDGET_LIMITS).toEqual({
      maxModelCalls: 8,
      maxTokens: 30_000,
      maxReflections: 1,
    });
  });

  it("blocks calls after maxModelCalls", () => {
    const tracker = new BudgetTracker({
      maxModelCalls: 1,
      maxTokens: 100,
      maxReflections: 1,
    });
    expect(tracker.canCallModel()).toBe(true);
    tracker.recordModelCall(10);
    expect(tracker.canCallModel()).toBe(false);
    expect(tracker.snapshot().exhausted).toBe(true);
  });

  it("blocks calls after maxTokens", () => {
    const tracker = new BudgetTracker({
      maxModelCalls: 8,
      maxTokens: 100,
      maxReflections: 1,
    });
    tracker.recordModelCall(100);
    expect(tracker.canCallModel()).toBe(false);
    expect(tracker.snapshot().tokensUsed).toBe(100);
  });

  it("allows at most one reflection", () => {
    const tracker = new BudgetTracker();
    expect(tracker.canReflect()).toBe(true);
    tracker.recordReflection();
    expect(tracker.canReflect()).toBe(false);
    expect(tracker.snapshot().reflectionCount).toBe(1);
  });

  it("rounds negative token counts up to zero", () => {
    const tracker = new BudgetTracker();
    tracker.recordModelCall(-50);
    expect(tracker.snapshot().tokensUsed).toBe(0);
  });
});

describe("report renderers", () => {
  const claims: Claim[] = [
    {
      id: "claim-1",
      quote: "Add API endpoint `getUser`",
      kind: "adds_api",
      status: "supported",
      evidence: [
        {
          path: "src/api.ts",
          lineStart: 1,
          lineEnd: 1,
          quote: "export function getUser() {}",
          commitSha: HEAD_SHA,
        },
      ],
      rationale: "Found getUser in added lines.",
      confidence: "high",
    },
    {
      id: "claim-2",
      quote: "Fix parser bug",
      kind: "fixes",
      status: "insufficient_evidence",
      evidence: [],
      rationale: "Needs semantic review.",
      confidence: "low",
      reason: { code: "requires_semantic_review" },
    },
  ];

  const report: ReviewReport = {
    schemaVersion: "1",
    generator: { name: "proofpr", version: "0.1.0" },
    input: {
      title: "Add API endpoint `getUser`",
      baseSha: BASE_SHA,
      headSha: HEAD_SHA,
      bodySha256: "abc123",
    },
    summary: summarizeClaims(claims),
    claims,
    warnings: [],
    budget: {
      modelCalls: 0,
      maxModelCalls: 8,
      tokensUsed: 0,
      maxTokens: 30_000,
      reflectionCount: 0,
      maxReflections: 1,
      exhausted: false,
    },
    trace: [
      { type: "node", name: "load_pr" },
      { type: "tool", name: "get_pr" },
    ],
  };

  it("renders Markdown with summary, claims, evidence and trace", () => {
    const markdown = renderMarkdown(report);
    expect(markdown).toContain("# ProofPR Review Report");
    expect(markdown).toContain("| supported | 1 |");
    expect(markdown).toContain("| insufficient_evidence | 1 |");
    expect(markdown).toContain("`src/api.ts:1`");
    expect(markdown).toContain("export function getUser() {}");
    expect(markdown).toContain("`requires_semantic_review`");
    expect(markdown).toContain("Model calls: 0/8");
    expect(markdown).toContain("node: load_pr");
  });

  it("renders Markdown cleanly when no claims exist", () => {
    const empty: ReviewReport = {
      ...report,
      claims: [],
      summary: summarizeClaims([]),
    };
    const markdown = renderMarkdown(empty);
    expect(markdown).toContain("_No verifiable claims were extracted._");
    expect(markdown).toContain("| total | 0 |");
  });

  it("renders JSON that parses back to a valid report", () => {
    const json = renderJson(report);
    const parsed = JSON.parse(json) as unknown;
    expect(ReviewReportSchema.safeParse(parsed).success).toBe(true);
  });

  it("escapes backticks in quoted evidence for Markdown", () => {
    const claim = {
      ...claims[0]!,
      evidence: [
        {
          ...claims[0]!.evidence[0]!,
          quote: "const s = `template`;",
        },
      ],
    };
    const markdown = renderMarkdown({
      ...report,
      claims: [claim],
      summary: summarizeClaims([claim]),
    });
    expect(markdown).toContain("\\`template\\`");
  });

  it("selects format in renderReport", () => {
    expect(renderReport(report, "json").trimStart().startsWith("{")).toBe(true);
    expect(renderReport(report, "markdown").startsWith("# ProofPR")).toBe(true);
  });
});
