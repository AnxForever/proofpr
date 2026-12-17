import { BudgetTracker } from "./budget.js";
import { classifyStatement, extractHeuristicClaims } from "./claims.js";
import { LocalGitBackend } from "./git.js";
import { runReview } from "./graph.js";
import { RunJournal } from "./journal.js";
import { createOpenAiCompatibleVerifierFromEnv } from "./llm-verifier.js";
import { renderReport } from "./report.js";
import {
  ClaimDraftSchema,
  type ClaimDraft,
  type ReviewReport,
} from "./schema.js";
import { ReadOnlyTools } from "./tools.js";
import type { SemanticVerifier } from "./verifier.js";

export interface ReviewPullRequestOptions {
  repoPath: string;
  baseRef: string;
  headRef: string;
  title?: string;
  body?: string;
  prUrl?: string;
  maxClaims?: number;
  withModel?: boolean;
  env?: NodeJS.ProcessEnv;
  verifier?: SemanticVerifier;
  budget?: BudgetTracker;
}

export interface ReviewClaimOptions
  extends Omit<ReviewPullRequestOptions, "maxClaims"> {
  quote: string;
}

export interface ExtractClaimsOptions {
  title?: string;
  body?: string;
  maxClaims?: number;
}

function assertMaxClaims(maxClaims: number | undefined): void {
  if (
    maxClaims !== undefined &&
    (!Number.isInteger(maxClaims) || maxClaims < 1 || maxClaims > 100)
  ) {
    throw new Error("maxClaims must be an integer in 1..100");
  }
}

function resolveVerifier(
  options: Pick<ReviewPullRequestOptions, "withModel" | "env" | "verifier">
): SemanticVerifier | undefined {
  if (options.verifier) {
    return options.verifier;
  }
  if (!options.withModel) {
    return undefined;
  }
  const verifier = createOpenAiCompatibleVerifierFromEnv(
    options.env ?? process.env
  );
  if (!verifier) {
    throw new Error("withModel requires PROOFPR_LLM_API_KEY or DEEPSEEK_API_KEY");
  }
  return verifier;
}

function createTools(options: ReviewPullRequestOptions): ReadOnlyTools {
  const backend = new LocalGitBackend({
    repoPath: options.repoPath,
    baseRef: options.baseRef,
    headRef: options.headRef,
    ...(options.title !== undefined ? { title: options.title } : {}),
    ...(options.body !== undefined ? { body: options.body } : {}),
    ...(options.prUrl !== undefined ? { prUrl: options.prUrl } : {}),
  });
  return new ReadOnlyTools(backend, new RunJournal());
}

/**
 * Review a PR-like local git diff using the same bounded, read-only pipeline as
 * the CLI, returning a validated ReviewReport for programmatic hosts.
 */
export async function reviewPullRequest(
  options: ReviewPullRequestOptions
): Promise<ReviewReport> {
  assertMaxClaims(options.maxClaims);
  const tools = createTools(options);
  const verifier = resolveVerifier(options);
  return runReview({
    tools,
    budget: options.budget ?? new BudgetTracker(),
    ...(verifier ? { verifier } : {}),
    ...(options.maxClaims !== undefined ? { maxClaims: options.maxClaims } : {}),
  });
}

/**
 * Verify one explicit claim quote against a local git diff.
 */
export async function reviewClaim(
  options: ReviewClaimOptions
): Promise<ReviewReport> {
  if (options.quote.trim().length === 0) {
    throw new Error("quote must not be empty");
  }
  const kind = classifyStatement(options.quote, true) ?? "other";
  const draft = ClaimDraftSchema.parse({
    id: "claim-1",
    quote: options.quote,
    kind,
  });
  const tools = createTools(options);
  const verifier = resolveVerifier(options);
  return runReview({
    tools,
    budget: options.budget ?? new BudgetTracker(),
    ...(verifier ? { verifier } : {}),
    extractor: () => [draft],
  });
}

/**
 * Extract heuristic claim drafts from PR title/body without reading a repo.
 */
export function extractClaimsFromText(
  options: ExtractClaimsOptions
): ClaimDraft[] {
  assertMaxClaims(options.maxClaims);
  const drafts = extractHeuristicClaims(
    {
      title: options.title ?? "",
      body: options.body ?? "",
      baseSha: "",
      headSha: "",
    },
    options.maxClaims !== undefined ? { maxClaims: options.maxClaims } : {}
  );
  return drafts.map((draft) => ClaimDraftSchema.parse(draft));
}

export function formatReviewReport(
  report: ReviewReport,
  format: "markdown" | "json" = "json"
): string {
  return renderReport(report, format);
}
