import { describe, expect, it } from "vitest";
import { splitFileLines } from "../src/paths.js";
import {
  computeEvalMetrics,
  EvalCaseSchema,
  formatEvalSummary,
  loadEvalCasesFile,
  parseEvalCasesJsonl,
  runEvalCases,
  type EvalCase,
  type EvalOutcome,
  type EvalResult,
} from "../src/eval.js";
import { ScriptedModel } from "../src/verifier.js";

const BASE_SHA = "1111111111111111111111111111111111111111";
const HEAD_SHA = "2222222222222222222222222222222222222222";
const SYNTHETIC_NOTES = "synthetic fixture; not a benchmark result";
const FIXTURE_PATH = "eval/fixtures/synthetic.jsonl";

function validCase(overrides: Partial<EvalCase> = {}): EvalCase {
  return {
    id: "test-1",
    source: "synthetic",
    pr: {
      title: "Adds unit tests for parser",
      body: "",
      baseSha: BASE_SHA,
      headSha: HEAD_SHA,
    },
    files: {
      "tests/parser.test.ts": 'test("works", () => {});\n',
    },
    changedFiles: [
      {
        path: "tests/parser.test.ts",
        status: "added",
        binary: false,
        addedLines: [{ line: 1, content: 'test("works", () => {});' }],
        removedLines: [],
      },
    ],
    expected: ["supported"],
    notes: SYNTHETIC_NOTES,
    ...overrides,
  };
}

function fixCase(id: string, expected: EvalCase["expected"]): EvalCase {
  return validCase({
    id,
    pr: {
      title: "Fixes parser bug",
      body: "",
      baseSha: BASE_SHA,
      headSha: HEAD_SHA,
    },
    files: { "src/parser.ts": "export function parse() {}\n" },
    changedFiles: [
      {
        path: "src/parser.ts",
        status: "added",
        binary: false,
        addedLines: [{ line: 1, content: "export function parse() {}" }],
        removedLines: [],
      },
    ],
    expected,
  });
}

function outcome(
  expected: EvalOutcome["expected"],
  predicted: EvalOutcome["predicted"],
  extra: Partial<EvalOutcome> = {}
): EvalOutcome {
  return {
    expected,
    predicted,
    citationValidity: { checked: 0, valid: 0, rate: 1, failures: [] },
    modelCalls: 0,
    tokensUsed: 0,
    ...extra,
  };
}

describe("eval JSONL parsing", () => {
  it("skips blank lines and parses a valid case", () => {
    const first = validCase({ id: "case-1" });
    const second = validCase({ id: "case-2", source: "local" });
    const text = `\n${JSON.stringify(first)}\n   \n${JSON.stringify(second)}\n\n`;

    const parsed = parseEvalCasesJsonl(text);

    expect(parsed).toHaveLength(2);
    expect(parsed[0]).toEqual(first);
    expect(parsed[1]).toEqual(second);
    expect(parsed[0]?.changedFiles[0]?.addedLines[0]).toEqual({
      line: 1,
      content: 'test("works", () => {});',
    });
  });

  it("reports the line number for invalid JSON", () => {
    const text = `${JSON.stringify(validCase())}\n\n{not valid json}\n`;

    expect(() => parseEvalCasesJsonl(text)).toThrow(/line 3/i);
  });

  it("rejects invalid schema: bad source, bad expected status, missing changedFiles", () => {
    const valid = validCase();
    const { changedFiles: _omitted, ...withoutChangedFiles } = valid;

    const badSource = JSON.stringify({ ...valid, source: "unknown" });
    const badStatus = JSON.stringify({
      ...valid,
      expected: ["maybe_supported"],
    });
    const badChangedFileStatus = JSON.stringify({
      ...valid,
      changedFiles: [
        {
          ...valid.changedFiles[0],
          status: "invented",
        },
      ],
    });
    const missingChangedFiles = JSON.stringify(withoutChangedFiles);

    expect(() => parseEvalCasesJsonl(badSource)).toThrow(/line 1/i);
    expect(() => parseEvalCasesJsonl(badSource)).toThrow(/source/i);
    expect(() => parseEvalCasesJsonl(badStatus)).toThrow(/line 1/i);
    expect(() => parseEvalCasesJsonl(badStatus)).toThrow(/expected/i);
    expect(() => parseEvalCasesJsonl(badChangedFileStatus)).toThrow(/line 1/i);
    expect(() => parseEvalCasesJsonl(badChangedFileStatus)).toThrow(
      /changedFiles/i
    );
    expect(() => parseEvalCasesJsonl(missingChangedFiles)).toThrow(/line 1/i);
    expect(() => parseEvalCasesJsonl(missingChangedFiles)).toThrow(
      /changedFiles/i
    );
  });

  it("loads eval/fixtures/synthetic.jsonl and validates every case", () => {
    const cases = loadEvalCasesFile(FIXTURE_PATH);

    expect(cases).toHaveLength(8);
    expect(new Set(cases.map((item) => item.id)).size).toBe(8);

    for (const item of cases) {
      expect(EvalCaseSchema.safeParse(item).success).toBe(true);
      expect(item.id).toMatch(/^syn-/);
      expect(item.source).toBe("synthetic");
      expect(item.notes).toBe(SYNTHETIC_NOTES);
      expect(item.pr.baseSha).toBe(BASE_SHA);
      expect(item.pr.headSha).toBe(HEAD_SHA);
      expect(item.expected.length).toBeGreaterThan(0);
      expect(item.changedFiles.length).toBeGreaterThan(0);

      for (const file of item.changedFiles) {
        const content = item.files[file.path];
        expect(content).toBeDefined();
        const lines = splitFileLines(content ?? "");
        for (const added of file.addedLines) {
          expect(lines[added.line - 1]).toBe(added.content);
        }
      }
    }
  });
});

describe("eval metrics", () => {
  it("computes TP/FP/FN and precision, recall, F1", () => {
    const metrics = computeEvalMetrics([
      outcome(
        ["supported", "contradicted", "contradicted"],
        ["contradicted", "contradicted", "supported"]
      ),
    ]);

    expect(metrics.tp).toBe(1);
    expect(metrics.fp).toBe(1);
    expect(metrics.fn).toBe(1);
    expect(metrics.precision).toBeCloseTo(0.5);
    expect(metrics.recall).toBeCloseTo(0.5);
    expect(metrics.f1).toBeCloseTo(0.5);
    expect(metrics.statusAccuracy).toBeCloseTo(1 / 3);
    expect(metrics.citationValidRate).toBe(1);
    expect(metrics.insufficientRate).toBe(0);
  });

  it("returns 0 for zero-denominator rates and 1 for empty citation checks", () => {
    const empty = computeEvalMetrics([]);
    expect(empty.totalCases).toBe(0);
    expect(empty.precision).toBe(0);
    expect(empty.recall).toBe(0);
    expect(empty.f1).toBe(0);
    expect(empty.statusAccuracy).toBe(0);
    expect(empty.insufficientRate).toBe(0);
    expect(empty.citationValidRate).toBe(1);
    expect(empty.avgFalsePositivesPerCase).toBe(0);
    expect(empty.avgModelCalls).toBe(0);
    expect(empty.avgTokensUsed).toBe(0);

    const noPositives = computeEvalMetrics([
      outcome(["supported"], ["supported"]),
    ]);
    expect(noPositives.tp).toBe(0);
    expect(noPositives.fp).toBe(0);
    expect(noPositives.fn).toBe(0);
    expect(noPositives.precision).toBe(0);
    expect(noPositives.recall).toBe(0);
    expect(noPositives.f1).toBe(0);
    expect(noPositives.citationValidRate).toBe(1);
    expect(noPositives.insufficientRate).toBe(0);
    expect(noPositives.statusAccuracy).toBe(1);
  });

  it("computes avgFalsePositivesPerCase only over all-supported expected cases", () => {
    const metrics = computeEvalMetrics([
      // Eligible: 1 false positive.
      outcome(["supported", "supported"], ["contradicted", "supported"]),
      // Eligible: 0 false positives.
      outcome(["supported"], ["supported"]),
      // Not eligible: expected includes contradicted; 1 false positive here is excluded.
      outcome(
        ["supported", "contradicted"],
        ["contradicted", "contradicted"]
      ),
      // Not eligible: expected contains insufficient_evidence.
      outcome(["insufficient_evidence"], ["supported"]),
    ]);

    expect(metrics.allSupportedCases).toBe(2);
    expect(metrics.totalFalsePositives).toBe(1);
    expect(metrics.avgFalsePositivesPerCase).toBeCloseTo(0.5);
    expect(metrics.fp).toBe(2);
  });
});

describe("runEvalCases", () => {
  it("runs deterministic synthetic cases and matches expected statuses", async () => {
    const cases = loadEvalCasesFile(FIXTURE_PATH);
    const result = await runEvalCases(cases);

    expect(result.cases.map((item) => item.id)).toEqual(
      cases.map((item) => item.id)
    );

    for (const caseResult of result.cases) {
      expect(caseResult.predicted).toEqual(caseResult.expected);
      expect(caseResult.matched).toBe(caseResult.expected.length);
      expect(caseResult.mismatches).toEqual([]);
      expect(caseResult.citationValidity.rate).toBe(1);
      expect(caseResult.modelCalls).toBe(0);
      expect(caseResult.tokensUsed).toBe(0);
    }

    const byId = new Map(
      result.cases.map((caseResult) => [caseResult.id, caseResult])
    );
    expect(byId.get("syn-adds-tests-with-test")?.predicted).toEqual([
      "supported",
    ]);
    expect(byId.get("syn-adds-tests-without-test")?.predicted).toEqual([
      "insufficient_evidence",
    ]);
    expect(byId.get("syn-adds-api-with-symbol")?.predicted).toEqual([
      "supported",
    ]);
    expect(byId.get("syn-adds-api-with-symbol")?.citationValidity).toMatchObject(
      { checked: 1, valid: 1, rate: 1, failures: [] }
    );
    expect(byId.get("syn-adds-api-missing-symbol")?.predicted).toEqual([
      "insufficient_evidence",
    ]);
    expect(byId.get("syn-updates-docs-with-readme")?.predicted).toEqual([
      "supported",
    ]);
    expect(byId.get("syn-updates-docs-without-docs")?.predicted).toEqual([
      "insufficient_evidence",
    ]);
    expect(byId.get("syn-fixes-claim")?.predicted).toEqual([
      "insufficient_evidence",
    ]);
    expect(byId.get("syn-refactor-only-claim")?.predicted).toEqual([
      "insufficient_evidence",
    ]);

    expect(result.metrics.totalCases).toBe(8);
    expect(result.metrics.totalExpected).toBe(8);
    expect(result.metrics.matched).toBe(8);
    expect(result.metrics.statusAccuracy).toBe(1);
    expect(result.metrics.citationValidRate).toBe(1);
    expect(result.metrics.insufficientRate).toBeCloseTo(5 / 8);
    expect(result.metrics.tp).toBe(0);
    expect(result.metrics.fp).toBe(0);
    expect(result.metrics.fn).toBe(0);
    expect(result.metrics.precision).toBe(0);
    expect(result.metrics.recall).toBe(0);
    expect(result.metrics.f1).toBe(0);
  });

  it("records missing and extra claims as mismatches against expected denominator", async () => {
    const missing = validCase({
      id: "missing-claim",
      expected: ["supported", "supported"],
    });
    const extra = validCase({
      id: "extra-claim",
      pr: {
        title: "Adds unit tests for parser",
        body: "Adds unit tests for lexer.",
        baseSha: BASE_SHA,
        headSha: HEAD_SHA,
      },
      expected: ["supported"],
    });

    const result = await runEvalCases([missing, extra]);

    const missingResult = result.cases[0];
    expect(missingResult?.predicted).toEqual(["supported"]);
    expect(missingResult?.matched).toBe(1);
    expect(missingResult?.mismatches).toEqual([
      { index: 1, expected: "supported", predicted: null },
    ]);

    const extraResult = result.cases[1];
    expect(extraResult?.predicted).toEqual(["supported", "supported"]);
    expect(extraResult?.matched).toBe(1);
    expect(extraResult?.mismatches).toEqual([
      { index: 1, expected: null, predicted: "supported" },
    ]);

    expect(result.metrics.totalExpected).toBe(3);
    expect(result.metrics.totalPredicted).toBe(3);
    expect(result.metrics.matched).toBe(2);
    expect(result.metrics.mismatches).toBe(2);
    expect(result.metrics.statusAccuracy).toBeCloseTo(2 / 3);
  });

  it("counts a valid contradicted verdict as TP with 100% citation validity", async () => {
    const evalCase = fixCase("contradicted-case", ["contradicted"]);
    const model = new ScriptedModel((request) => ({
      claimId: request.claim.id,
      status: "contradicted",
      evidence: [
        {
          path: "src/parser.ts",
          lineStart: 1,
          lineEnd: 1,
          quote: "export function parse() {}",
          commitSha: HEAD_SHA,
        },
      ],
      rationale: "The changed code does not implement the claimed fix.",
      confidence: "medium",
      tokensUsed: 42,
    }));

    const result = await runEvalCases([evalCase], { verifier: model });

    expect(result.cases[0]?.predicted).toEqual(["contradicted"]);
    expect(result.metrics.tp).toBe(1);
    expect(result.metrics.fp).toBe(0);
    expect(result.metrics.fn).toBe(0);
    expect(result.metrics.precision).toBe(1);
    expect(result.metrics.recall).toBe(1);
    expect(result.metrics.f1).toBe(1);
    expect(result.metrics.citationValidRate).toBe(1);
    expect(result.cases[0]?.citationValidity).toEqual({
      checked: 1,
      valid: 1,
      rate: 1,
      failures: [],
    });
    expect(result.cases[0]?.modelCalls).toBe(1);
    expect(result.cases[0]?.tokensUsed).toBe(42);
  });

  it("downgrades invalid evidence to insufficient and keeps citationValidRate at 1", async () => {
    const evalCase = fixCase("invalid-evidence-case", ["supported"]);
    const model = new ScriptedModel((request) => ({
      claimId: request.claim.id,
      status: "supported",
      evidence: [
        {
          path: "src/parser.ts",
          lineStart: 1,
          lineEnd: 1,
          quote: "WRONG QUOTE",
          commitSha: HEAD_SHA,
        },
      ],
      rationale: "Claims the parser was added.",
      confidence: "high",
    }));

    const result = await runEvalCases([evalCase], { verifier: model });

    expect(result.cases[0]?.predicted).toEqual(["insufficient_evidence"]);
    expect(result.cases[0]?.report.claims[0]?.reason?.code).toBe(
      "citation_invalid"
    );
    expect(result.cases[0]?.citationValidity).toEqual({
      checked: 0,
      valid: 0,
      rate: 1,
      failures: [],
    });
    expect(result.metrics.citationValidRate).toBe(1);
    expect(result.metrics.tp).toBe(0);
    expect(result.metrics.fp).toBe(0);
    expect(result.metrics.fn).toBe(0);
    expect(result.cases[0]?.modelCalls).toBe(2);
  });

  it("isolates budget and model calls per case with default BudgetTracker", async () => {
    const model = new ScriptedModel((request) => ({
      claimId: request.claim.id,
      status: "supported",
      evidence: [
        {
          path: "src/parser.ts",
          lineStart: 1,
          lineEnd: 1,
          quote: "export function parse() {}",
          commitSha: HEAD_SHA,
        },
      ],
      rationale: "The added function implements the parser.",
      confidence: "high",
      tokensUsed: 100,
    }));

    const result = await runEvalCases(
      [fixCase("budget-a", ["supported"]), fixCase("budget-b", ["supported"])],
      { verifier: model }
    );

    expect(model.calls).toHaveLength(2);
    expect(result.cases.map((item) => item.modelCalls)).toEqual([1, 1]);
    expect(result.cases.map((item) => item.tokensUsed)).toEqual([100, 100]);
    expect(result.cases.map((item) => item.report.budget.modelCalls)).toEqual([
      1, 1,
    ]);
    expect(result.cases.map((item) => item.report.budget.tokensUsed)).toEqual([
      100, 100,
    ]);
    expect(result.metrics.avgModelCalls).toBe(1);
    expect(result.metrics.avgTokensUsed).toBe(100);
  });

  it("returns JSON-serializable results", async () => {
    const result = await runEvalCases(loadEvalCasesFile(FIXTURE_PATH));
    const serialized = JSON.stringify(result);

    expect(typeof serialized).toBe("string");
    const roundTrip = JSON.parse(serialized) as EvalResult;
    expect(roundTrip.metrics).toEqual(result.metrics);
    expect(roundTrip.cases.map((item) => item.id)).toEqual(
      result.cases.map((item) => item.id)
    );
    expect(roundTrip.rawCases).toHaveLength(8);
  });
});

describe("formatEvalSummary", () => {
  it("includes metric names and case ids", async () => {
    const result = await runEvalCases(loadEvalCasesFile(FIXTURE_PATH));
    const summary = formatEvalSummary(result);

    for (const metricName of [
      "precision",
      "recall",
      "f1",
      "tp=",
      "fp=",
      "fn=",
      "statusAccuracy",
      "citationValidRate",
      "insufficientRate",
      "avgFalsePositivesPerCase",
      "avgModelCalls",
      "avgTokensUsed",
    ]) {
      expect(summary).toContain(metricName);
    }

    for (const caseResult of result.cases) {
      expect(summary).toContain(caseResult.id);
    }
    expect(summary.split("\n").length).toBeGreaterThan(result.cases.length);
  });
});
