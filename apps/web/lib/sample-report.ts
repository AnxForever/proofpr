import type { ReviewReport } from "./report-schema";

export const SAMPLE_REPORT_TITLE =
  "示例 / 演示报告（非基准）：新增 /health 接口与测试";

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
      quote: "新增一个返回服务状态的 GET /health 接口。",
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
        "src/server.ts 中新增的路由定义了 GET /health，并返回 JSON 格式的服务状态。",
      confidence: "high",
    },
    {
      id: "sample-claim-2",
      quote: "新增覆盖 /health 接口的单元测试。",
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
        "唯一新增的测试只检查了已有的 /ready 路由，从未调用 /health。",
      confidence: "medium",
    },
    {
      id: "sample-claim-3",
      quote: "修复启动期间的间歇性连接超时问题。",
      kind: "fixes",
      status: "insufficient_evidence",
      evidence: [],
      rationale:
        "该示例没有配置语义核查器，无法将修复声明与运行时行为证据进行核对。",
      confidence: "low",
      reason: {
        code: "semantic_verifier_not_configured",
        detail: "演示报告：该示例禁用了语义核查。",
      },
    },
  ],
  warnings: [
    "示例 / 演示报告：仅为界面展示编写的数据，不是基准评测结果。",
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
      detail: "已加载示例 diff（演示数据）。",
    },
    {
      type: "node",
      name: "extract_claims",
      detail: "提取到 3 条示例声明。",
    },
    {
      type: "node",
      name: "verify_claims",
      detail: "仅运行确定性证据检查，未调用模型。",
    },
  ],
};
