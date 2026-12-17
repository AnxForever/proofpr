import type { ReviewReport } from "./report-schema";

export const SAMPLE_REPORT_TITLE =
  "Sample / demo report (not a benchmark): Add /health endpoint and tests";

const BASE_SHA = "a1b2c3d4e5f6a7b8c9d0e1f2a3b4c5d6e7f8a9b0";
const HEAD_SHA = "3f9c2a7d1e4b5c6d7e8f9a0b1c2d3e4f5a6b7c8d";

/**
 * A hand-written demo report that illustrates every claim status.
 * It is clearly marked as sample data and is NOT a benchmark result.
 */
export const SAMPLE_REPORT: ReviewReport = {
  schemaVersion: "1",
  generator: {
    name: "proofpr",
    version: "0.1.0-sample",
  },
  input: {
    title: SAMPLE_REPORT_TITLE,
    baseSha: BASE_SHA,
    headSha: HEAD_SHA,
    prUrl: "https://example.com/sample/demo/pull/42",
  },
  summary: {
    total: 3,
    supported: 1,
    contradicted: 1,
    insufficient: 1,
  },
  claims: [
    {
      id: "sample-claim-1",
      quote: "Adds a GET /health endpoint that returns service status.",
      kind: "adds_api",
      status: "supported",
      evidence: [
        {
          path: "src/server.ts",
          lineStart: 12,
          lineEnd: 15,
          quote:
            'app.get("/health", (_req, res) => {\n  res.json({ status: "ok" });\n});',
          commitSha: HEAD_SHA,
        },
      ],
      rationale:
        "The added route in src/server.ts defines GET /health and returns a JSON status payload.",
      confidence: "high",
    },
    {
      id: "sample-claim-2",
      quote: "Adds unit tests covering the new /health endpoint.",
      kind: "adds_tests",
      status: "contradicted",
      evidence: [
        {
          path: "tests/server.test.ts",
          lineStart: 4,
          lineEnd: 7,
          quote:
            'test("returns ready", async () => {\n  await request(app).get("/ready").expect(200);\n});',
          commitSha: HEAD_SHA,
        },
      ],
      rationale:
        "The only added test exercises the existing /ready route and never calls /health.",
      confidence: "medium",
    },
    {
      id: "sample-claim-3",
      quote: "Fixes the intermittent connection timeout during startup.",
      kind: "fixes",
      status: "insufficient_evidence",
      evidence: [],
      rationale:
        "No semantic verifier was configured for this sample, so the fix claim could not be checked against behavioural evidence.",
      confidence: "low",
      reason: {
        code: "semantic_verifier_not_configured",
        detail: "Demo report: semantic checking is disabled for this sample.",
      },
    },
  ],
  warnings: [
    "Sample / demo report: hand-written data for UI illustration only. Not a benchmark result.",
  ],
  budget: {
    modelCalls: 0,
    maxModelCalls: 8,
    tokensUsed: 0,
    maxTokens: 30000,
    reflectionCount: 0,
    maxReflections: 1,
    exhausted: false,
  },
  trace: [
    {
      type: "node",
      name: "load_diff",
      detail: "Sample diff loaded (demo data).",
    },
    {
      type: "node",
      name: "extract_claims",
      detail: "3 sample claims extracted.",
    },
    {
      type: "node",
      name: "verify_claims",
      detail: "Deterministic evidence checks only; no model calls.",
    },
  ],
};
