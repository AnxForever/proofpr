import { describe, expect, it } from "vitest";
import {
  ClaimSchema,
  EvidenceRefSchema,
  ReviewReportSchema,
  summarizeClaims,
  type Claim,
  type ReviewReport,
} from "../src/schema.js";
import { BASE_SHA, HEAD_SHA } from "./helpers.js";

const evidence = {
  path: "src/foo.ts",
  lineStart: 2,
  lineEnd: 2,
  quote: "export function foo() {}",
  commitSha: HEAD_SHA,
};

describe("ClaimSchema", () => {
  it("accepts a supported claim with valid evidence", () => {
    const result = ClaimSchema.safeParse({
      id: "claim-1",
      quote: "Add API endpoint `foo`",
      kind: "adds_api",
      status: "supported",
      evidence: [evidence],
      rationale: "Found foo in added lines.",
      confidence: "high",
    });
    expect(result.success).toBe(true);
  });

  it("rejects a supported claim without evidence", () => {
    const result = ClaimSchema.safeParse({
      id: "claim-1",
      quote: "Adds tests",
      kind: "adds_tests",
      status: "supported",
      evidence: [],
      rationale: "No evidence",
      confidence: "high",
    });
    expect(result.success).toBe(false);
  });

  it("requires a reason for insufficient_evidence", () => {
    const result = ClaimSchema.safeParse({
      id: "claim-1",
      quote: "Fix parser bug",
      kind: "fixes",
      status: "insufficient_evidence",
      evidence: [],
      rationale: "Needs semantic review",
      confidence: "low",
    });
    expect(result.success).toBe(false);
  });

  it("accepts insufficient_evidence with a reason", () => {
    const result = ClaimSchema.safeParse({
      id: "claim-1",
      quote: "Fix parser bug",
      kind: "fixes",
      status: "insufficient_evidence",
      evidence: [],
      rationale: "Needs semantic review",
      confidence: "low",
      reason: { code: "requires_semantic_review" },
    });
    expect(result.success).toBe(true);
  });

  it("rejects an inverted evidence line range", () => {
    const result = EvidenceRefSchema.safeParse({
      ...evidence,
      lineStart: 5,
      lineEnd: 2,
    });
    expect(result.success).toBe(false);
  });

  it.each(["../.env", "/etc/passwd", "src\\foo.ts", "a/../b.ts", ""])(
    "rejects unsafe evidence path %j",
    (path) => {
      const result = EvidenceRefSchema.safeParse({ ...evidence, path });
      expect(result.success).toBe(false);
    }
  );

  it("accepts multiline evidence quotes when range is valid", () => {
    const result = EvidenceRefSchema.safeParse({
      ...evidence,
      lineStart: 1,
      lineEnd: 3,
      quote: "line one\nline two",
    });
    expect(result.success).toBe(true);
  });
});

describe("ReviewReportSchema", () => {
  const claims: Claim[] = [
    {
      id: "c1",
      quote: "Adds tests",
      kind: "adds_tests",
      status: "supported",
      evidence: [evidence],
      rationale: "Test file changed.",
      confidence: "high",
    },
  ];

  const baseReport: ReviewReport = {
    schemaVersion: "1",
    generator: { name: "proofpr", version: "0.1.0" },
    input: {
      title: "Adds tests",
      baseSha: BASE_SHA,
      headSha: HEAD_SHA,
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
    trace: [{ type: "node", name: "report" }],
  };

  it("accepts a valid report", () => {
    expect(ReviewReportSchema.safeParse(baseReport).success).toBe(true);
  });

  it("rejects mismatched summary counts", () => {
    const invalid = {
      ...baseReport,
      summary: { total: 2, supported: 1, contradicted: 0, insufficient: 1 },
    };
    expect(ReviewReportSchema.safeParse(invalid).success).toBe(false);
  });
});
