/**
 * Offline evaluation harness for ProofPR (P2).
 *
 * Loads JSONL evaluation cases, runs the review graph against an in-memory
 * repository, validates citations, and computes claim-level metrics.
 * The module performs no network I/O and depends only on zod and node:fs.
 */
import { readFileSync } from "node:fs";
import { z } from "zod";
import { BudgetTracker } from "./budget.js";
import { validateClaimEvidence } from "./citations.js";
import type { ChangedFile, ChangedFileStatus } from "./diff.js";
import { runReview } from "./graph.js";
import { RunJournal } from "./journal.js";
import {
  ClaimStatusSchema,
  type ClaimStatus,
  type ReviewReport,
} from "./schema.js";
import {
  ReadOnlyTools,
  type PrMeta,
  type RepositoryBackend,
} from "./tools.js";
import type { SemanticVerifier } from "./verifier.js";

export const EVAL_SOURCES = ["synthetic", "local", "AIDev", "PR-MCI"] as const;
export const EvalSourceSchema = z.enum(EVAL_SOURCES);
export type EvalSource = z.infer<typeof EvalSourceSchema>;

const EVAL_CHANGED_FILE_STATUSES = [
  "added",
  "modified",
  "deleted",
  "renamed",
  "copied",
  "unknown",
] as const satisfies readonly ChangedFileStatus[];

export const EvalChangedFileStatusSchema = z.enum(EVAL_CHANGED_FILE_STATUSES);

export const EvalLineSchema = z.object({
  line: z.number().int().positive(),
  content: z.string(),
});
export type EvalLine = z.infer<typeof EvalLineSchema>;

export const EvalChangedFileSchema = z.object({
  path: z.string().min(1),
  oldPath: z.string().min(1).optional(),
  status: EvalChangedFileStatusSchema,
  binary: z.boolean(),
  addedLines: z.array(EvalLineSchema),
  removedLines: z.array(EvalLineSchema),
});
export type EvalChangedFile = z.infer<typeof EvalChangedFileSchema>;

export const EvalPrSchema = z.object({
  title: z.string(),
  body: z.string(),
  baseSha: z.string().min(1),
  headSha: z.string().min(1),
  prUrl: z.string().url().optional(),
});
export type EvalPr = z.infer<typeof EvalPrSchema>;

export const EvalCaseSchema = z.object({
  id: z.string().min(1),
  source: EvalSourceSchema,
  pr: EvalPrSchema,
  files: z.record(z.string(), z.string()),
  changedFiles: z.array(EvalChangedFileSchema),
  expected: z.array(ClaimStatusSchema),
  notes: z.string().optional(),
});
export type EvalCase = z.infer<typeof EvalCaseSchema>;

function describeIssues(error: z.ZodError): string {
  return error.issues
    .map((issue) => {
      const path =
        issue.path.length > 0 ? issue.path.map(String).join(".") : "<root>";
      return `${path}: ${issue.message}`;
    })
    .join("; ");
}

/**
 * Parses JSONL evaluation cases. Blank (whitespace-only) lines are skipped;
 * line numbers in thrown errors are 1-based and refer to the original text.
 */
export function parseEvalCasesJsonl(text: string): EvalCase[] {
  const cases: EvalCase[] = [];
  const lines = text.split(/\r?\n/);

  for (let index = 0; index < lines.length; index += 1) {
    const raw = lines[index] ?? "";
    if (raw.trim().length === 0) {
      continue;
    }
    const lineNumber = index + 1;

    let value: unknown;
    try {
      value = JSON.parse(raw) as unknown;
    } catch (error) {
      const detail = error instanceof Error ? error.message : String(error);
      throw new Error(`Invalid JSON on line ${lineNumber}: ${detail}`);
    }

    const parsed = EvalCaseSchema.safeParse(value);
    if (!parsed.success) {
      throw new Error(
        `Invalid eval case schema on line ${lineNumber}: ${describeIssues(parsed.error)}`
      );
    }
    cases.push(parsed.data);
  }

  return cases;
}

/** Reads a UTF-8 JSONL file and parses it with {@link parseEvalCasesJsonl}. */
export function loadEvalCasesFile(filePath: string): EvalCase[] {
  const text = readFileSync(filePath, "utf8");
  return parseEvalCasesJsonl(text);
}

/**
 * Internal in-memory repository backing the tools for a single eval case.
 * `readCiSummary` always returns null so evaluation stays offline/deterministic.
 */
class InMemoryEvalRepository implements RepositoryBackend {
  private readonly pr: PrMeta;

  constructor(private readonly evalCase: EvalCase) {
    const { title, body, baseSha, headSha, prUrl } = evalCase.pr;
    this.pr = {
      title,
      body,
      baseSha,
      headSha,
      ...(prUrl !== undefined ? { prUrl } : {}),
    };
  }

  getPr(): PrMeta {
    return this.pr;
  }

  getChangedFiles(): ChangedFile[] {
    return this.evalCase.changedFiles;
  }

  readFile(path: string): string {
    if (!Object.prototype.hasOwnProperty.call(this.evalCase.files, path)) {
      throw new Error(`file not found: ${path}`);
    }
    const files: Readonly<Record<string, string | undefined>> =
      this.evalCase.files;
    const content = files[path];
    if (content === undefined) {
      throw new Error(`file not found: ${path}`);
    }
    return content;
  }

  fileExists(path: string): boolean {
    return Object.prototype.hasOwnProperty.call(this.evalCase.files, path);
  }

  readCiSummary(): string | null {
    return null;
  }
}

export interface EvalMismatch {
  /** Zero-based claim index in the order extracted by the review graph. */
  index: number;
  /** Expected status, or null when the model produced an extra claim. */
  expected: ClaimStatus | null;
  /** Predicted status, or null when an expected claim is missing. */
  predicted: ClaimStatus | null;
}

export interface CitationFailure {
  claimId: string;
  detail: string;
}

export interface CitationValiditySummary {
  /** Number of final supported/contradicted claims that were checked. */
  checked: number;
  /** Number of checked claims whose evidence passed validation. */
  valid: number;
  /** valid / checked, or 1 when checked is 0 (no positive assertions). */
  rate: number;
  failures: CitationFailure[];
}

export interface EvalOutcome {
  expected: ClaimStatus[];
  predicted: ClaimStatus[];
  citationValidity: CitationValiditySummary;
  modelCalls: number;
  tokensUsed: number;
}

export interface CaseResult extends EvalOutcome {
  id: string;
  source: EvalSource;
  /** Number of index-aligned status matches. */
  matched: number;
  /** Expected/predicted mismatches, including missing and extra claims. */
  mismatches: EvalMismatch[];
  report: ReviewReport;
}

/**
 * Aggregate claim-level metrics across all evaluated cases.
 *
 * Definitions:
 * - Claims are aligned by extraction order (index i of expected vs predicted).
 *   A missing predicted claim at an expected index is treated as `null`; an
 *   extra predicted claim beyond the expected array has an expected value of
 *   `null` and is reported as a mismatch.
 * - Positive class = `contradicted`; negative class = `supported`.
 *   `insufficient_evidence` is neither positive nor negative.
 * - `tp` = predicted contradicted AND expected contradicted.
 * - `fp` = predicted contradicted AND expected supported.
 * - `fn` = expected contradicted AND predicted is not contradicted (supported,
 *   insufficient_evidence, or missing).
 *   Predicted contradicted where expected is insufficient_evidence or beyond
 *   the expected array is not counted as TP/FP/FN because it has no supported
 *   or contradicted expected label.
 * - `precision` = tp / (tp + fp); `recall` = tp / (tp + fn);
 *   `f1` = 2 * precision * recall / (precision + recall). Each is 0 when its
 *   denominator is 0.
 * - `statusAccuracy` = matched / totalExpected, where `matched` counts indices
 *   whose expected and predicted statuses are both present and equal. It is 0
 *   when totalExpected is 0. Missing and extra predicted claims are counted in
 *   `mismatches` but do not change the expected-status denominator.
 * - `citationValidRate` = citationValid / citationChecked over final
 *   supported/contradicted claims; it is 1 when no positive assertions exist.
 * - `insufficientRate` = predicted insufficient claims / totalPredicted; it is
 *   0 when there are no predicted claims.
 * - `avgFalsePositivesPerCase` = mean per-case FP count over eligible cases
 *   whose expected list is non-empty and contains only `supported` statuses;
 *   it is 0 when there are no eligible cases. Each eligible case's FP count is
 *   the number of indices with expected supported and predicted contradicted
 *   (the same FP definition as above).
 * - `avgModelCalls` and `avgTokensUsed` = means over all cases of the per-case
 *   budget deltas (with the default per-case BudgetTracker these equal
 *   report.budget.modelCalls and report.budget.tokensUsed); 0 for no cases.
 */
export interface EvalMetrics {
  totalCases: number;
  totalExpected: number;
  totalPredicted: number;
  matched: number;
  mismatches: number;
  tp: number;
  fp: number;
  fn: number;
  precision: number;
  recall: number;
  f1: number;
  statusAccuracy: number;
  citationChecked: number;
  citationValid: number;
  citationValidRate: number;
  totalInsufficient: number;
  insufficientRate: number;
  allSupportedCases: number;
  totalFalsePositives: number;
  avgFalsePositivesPerCase: number;
  avgModelCalls: number;
  avgTokensUsed: number;
}

export interface EvalResult {
  metrics: EvalMetrics;
  cases: CaseResult[];
  rawCases?: EvalCase[];
}

export interface EvalRunOptions {
  /** Optional semantic verifier shared across cases. */
  verifier?: SemanticVerifier;
  /**
   * When omitted, each case gets a fresh BudgetTracker for isolated per-case
   * cost accounting. When provided, the same tracker is shared across cases.
   */
  budget?: BudgetTracker;
  /** Optional override for the review graph's max claim count. */
  maxClaims?: number;
}

function safeRatio(numerator: number, denominator: number): number {
  return denominator === 0 ? 0 : numerator / denominator;
}

/**
 * Computes aggregate metrics from case outcomes. See {@link EvalMetrics} for
 * the exact formulas and denominators.
 */
export function computeEvalMetrics(
  cases: readonly EvalOutcome[]
): EvalMetrics {
  let totalExpected = 0;
  let totalPredicted = 0;
  let matched = 0;
  let mismatches = 0;
  let tp = 0;
  let fp = 0;
  let fn = 0;
  let citationChecked = 0;
  let citationValid = 0;
  let totalInsufficient = 0;
  let allSupportedCases = 0;
  let totalFalsePositives = 0;
  let totalModelCalls = 0;
  let totalTokensUsed = 0;

  for (const outcome of cases) {
    const expected = outcome.expected;
    const predicted = outcome.predicted;
    totalExpected += expected.length;
    totalPredicted += predicted.length;

    const length = Math.max(expected.length, predicted.length);
    let caseFalsePositives = 0;

    for (let index = 0; index < length; index += 1) {
      const expectedStatus: ClaimStatus | null = expected[index] ?? null;
      const predictedStatus: ClaimStatus | null = predicted[index] ?? null;

      if (expectedStatus !== null && expectedStatus === predictedStatus) {
        matched += 1;
      }
      if (expectedStatus !== predictedStatus) {
        mismatches += 1;
      }

      if (expectedStatus === "contradicted") {
        if (predictedStatus === "contradicted") {
          tp += 1;
        } else {
          fn += 1;
        }
      } else if (
        expectedStatus === "supported" &&
        predictedStatus === "contradicted"
      ) {
        fp += 1;
        caseFalsePositives += 1;
      }
    }

    totalInsufficient += predicted.filter(
      (status) => status === "insufficient_evidence"
    ).length;
    citationChecked += outcome.citationValidity.checked;
    citationValid += outcome.citationValidity.valid;
    totalModelCalls += outcome.modelCalls;
    totalTokensUsed += outcome.tokensUsed;

    if (
      expected.length > 0 &&
      expected.every((status) => status === "supported")
    ) {
      allSupportedCases += 1;
      totalFalsePositives += caseFalsePositives;
    }
  }

  const precision = safeRatio(tp, tp + fp);
  const recall = safeRatio(tp, tp + fn);
  const f1 =
    precision + recall === 0
      ? 0
      : (2 * precision * recall) / (precision + recall);
  const totalCases = cases.length;

  return {
    totalCases,
    totalExpected,
    totalPredicted,
    matched,
    mismatches,
    tp,
    fp,
    fn,
    precision,
    recall,
    f1,
    statusAccuracy: safeRatio(matched, totalExpected),
    citationChecked,
    citationValid,
    citationValidRate:
      citationChecked === 0 ? 1 : citationValid / citationChecked,
    totalInsufficient,
    insufficientRate: safeRatio(totalInsufficient, totalPredicted),
    allSupportedCases,
    totalFalsePositives,
    avgFalsePositivesPerCase: safeRatio(
      totalFalsePositives,
      allSupportedCases
    ),
    avgModelCalls: safeRatio(totalModelCalls, totalCases),
    avgTokensUsed: safeRatio(totalTokensUsed, totalCases),
  };
}

/**
 * Runs every case through the review graph using an in-memory repository.
 *
 * A fresh RunJournal is used per case. Unless `options.budget` is explicitly
 * provided, a fresh BudgetTracker is also created per case, so modelCalls and
 * tokensUsed on each CaseResult (and report.budget) are per-case values. If a
 * shared BudgetTracker is passed, per-case modelCalls/tokensUsed are the delta
 * observed while running that case, while report.budget reflects the shared
 * tracker's cumulative snapshot.
 */
export async function runEvalCases(
  cases: readonly EvalCase[],
  options: EvalRunOptions = {}
): Promise<EvalResult> {
  const results: CaseResult[] = [];

  for (const evalCase of cases) {
    const journal = new RunJournal();
    const tools = new ReadOnlyTools(
      new InMemoryEvalRepository(evalCase),
      journal
    );
    const budget = options.budget ?? new BudgetTracker();
    const before = budget.snapshot();

    const report = await runReview({
      tools,
      budget,
      ...(options.verifier !== undefined
        ? { verifier: options.verifier }
        : {}),
      ...(options.maxClaims !== undefined
        ? { maxClaims: options.maxClaims }
        : {}),
    });

    const after = budget.snapshot();
    const modelCalls = Math.max(0, after.modelCalls - before.modelCalls);
    const tokensUsed = Math.max(0, after.tokensUsed - before.tokensUsed);

    const expected = [...evalCase.expected];
    const predicted = report.claims.map((claim) => claim.status);
    const mismatches: EvalMismatch[] = [];
    const maxLength = Math.max(expected.length, predicted.length);
    let matched = 0;

    for (let index = 0; index < maxLength; index += 1) {
      const expectedStatus: ClaimStatus | null = expected[index] ?? null;
      const predictedStatus: ClaimStatus | null = predicted[index] ?? null;
      if (expectedStatus !== null && expectedStatus === predictedStatus) {
        matched += 1;
      }
      if (expectedStatus !== predictedStatus) {
        mismatches.push({
          index,
          expected: expectedStatus,
          predicted: predictedStatus,
        });
      }
    }

    const failures: CitationFailure[] = [];
    let citationChecked = 0;
    let citationValid = 0;

    for (const claim of report.claims) {
      if (claim.status !== "supported" && claim.status !== "contradicted") {
        continue;
      }
      citationChecked += 1;
      const check = validateClaimEvidence(claim, tools, evalCase.pr.headSha);
      if (check.valid) {
        citationValid += 1;
      } else {
        failures.push({
          claimId: claim.id,
          detail: check.detail ?? "invalid citation",
        });
      }
    }

    const citationValidity: CitationValiditySummary = {
      checked: citationChecked,
      valid: citationValid,
      rate: citationChecked === 0 ? 1 : citationValid / citationChecked,
      failures,
    };

    results.push({
      id: evalCase.id,
      source: evalCase.source,
      expected,
      predicted,
      matched,
      mismatches,
      citationValidity,
      modelCalls,
      tokensUsed,
      report,
    });
  }

  return {
    metrics: computeEvalMetrics(results),
    cases: results,
    rawCases: [...cases],
  };
}

function formatRate(value: number): string {
  return value.toFixed(3);
}

/**
 * Formats an evaluation result as a compact multi-line human-readable summary
 * containing aggregate metrics and one line per case.
 */
export function formatEvalSummary(result: EvalResult): string {
  const metrics = result.metrics;
  const lines: string[] = [
    `eval: cases=${metrics.totalCases} expected=${metrics.totalExpected} predicted=${metrics.totalPredicted}`,
    `precision=${formatRate(metrics.precision)} recall=${formatRate(metrics.recall)} f1=${formatRate(metrics.f1)} (tp=${metrics.tp} fp=${metrics.fp} fn=${metrics.fn})`,
    `statusAccuracy=${formatRate(metrics.statusAccuracy)} matched=${metrics.matched} mismatches=${metrics.mismatches}`,
    `citationValidRate=${formatRate(metrics.citationValidRate)} (${metrics.citationValid}/${metrics.citationChecked})`,
    `insufficientRate=${formatRate(metrics.insufficientRate)} (${metrics.totalInsufficient}/${metrics.totalPredicted})`,
    `avgFalsePositivesPerCase=${formatRate(metrics.avgFalsePositivesPerCase)} (allSupportedCases=${metrics.allSupportedCases} totalFalsePositives=${metrics.totalFalsePositives})`,
    `avgModelCalls=${metrics.avgModelCalls.toFixed(2)} avgTokensUsed=${metrics.avgTokensUsed.toFixed(1)}`,
  ];

  for (const caseResult of result.cases) {
    const verdict = caseResult.mismatches.length === 0 ? "MATCH" : "MISMATCH";
    lines.push(
      `${caseResult.id} [${caseResult.source}] ${verdict} ` +
        `expected=[${caseResult.expected.join(",")}] ` +
        `predicted=[${caseResult.predicted.join(",")}] ` +
        `matched=${caseResult.matched} ` +
        `citations=${caseResult.citationValidity.valid}/${caseResult.citationValidity.checked} ` +
        `modelCalls=${caseResult.modelCalls} tokensUsed=${caseResult.tokensUsed}`
    );
  }

  return lines.join("\n");
}
