import { z } from "zod";

export const CLAIM_KINDS = [
  "adds_tests",
  "adds_api",
  "refactor_only",
  "fixes",
  "updates_docs",
  "other",
] as const;

export const CLAIM_STATUSES = [
  "supported",
  "contradicted",
  "insufficient_evidence",
] as const;

export const CONFIDENCES = ["low", "medium", "high"] as const;

export const INSUFFICIENT_REASON_CODES = [
  "empty_pr_text",
  "no_tests_in_diff",
  "symbol_not_in_added_lines",
  "no_docs_in_diff",
  "requires_semantic_review",
  "empty_evidence_file",
  "line_out_of_range",
  "tool_error",
  "citation_invalid",
  "budget_exhausted",
  "semantic_verifier_not_configured",
  "semantic_verifier_error",
  "invalid_model_output",
] as const;

function isSafeRepoPath(path: string): boolean {
  if (!path || path.includes("\\") || path.includes("\0")) {
    return false;
  }
  if (path.startsWith("/") || /^[A-Za-z]:/.test(path)) {
    return false;
  }
  const segments = path.split("/");
  return segments.every(
    (segment) => segment.length > 0 && segment !== "." && segment !== ".."
  );
}

export const ClaimKindSchema = z.enum(CLAIM_KINDS);
export const ClaimStatusSchema = z.enum(CLAIM_STATUSES);
export const ConfidenceSchema = z.enum(CONFIDENCES);
export const InsufficientReasonCodeSchema = z.enum(INSUFFICIENT_REASON_CODES);

export const EvidenceRefSchema = z
  .object({
    path: z.string().min(1).refine(isSafeRepoPath, "evidence path must be a safe relative path"),
    lineStart: z.number().int().positive(),
    lineEnd: z.number().int().positive(),
    quote: z.string().min(1),
    commitSha: z.string().min(1),
  })
  .superRefine((evidence, context) => {
    if (evidence.lineEnd < evidence.lineStart) {
      context.addIssue({
        code: "custom",
        path: ["lineEnd"],
        message: "lineEnd must be greater than or equal to lineStart",
      });
    }
  });

export const InsufficientReasonSchema = z.object({
  code: InsufficientReasonCodeSchema,
  detail: z.string().min(1).optional(),
});

export const ClaimSchema = z
  .object({
    id: z.string().min(1),
    quote: z.string().min(1),
    kind: ClaimKindSchema,
    status: ClaimStatusSchema,
    evidence: z.array(EvidenceRefSchema),
    rationale: z.string().min(1),
    confidence: ConfidenceSchema,
    reason: InsufficientReasonSchema.optional(),
  })
  .superRefine((claim, context) => {
    if (claim.status !== "insufficient_evidence" && claim.evidence.length === 0) {
      context.addIssue({
        code: "custom",
        path: ["evidence"],
        message: `${claim.status} claims require at least one evidence reference`,
      });
    }
    if (claim.status === "insufficient_evidence" && !claim.reason) {
      context.addIssue({
        code: "custom",
        path: ["reason"],
        message: "insufficient_evidence claims require a reason",
      });
    }
  });

export const TraceEventSchema = z.object({
  type: z.enum(["node", "tool", "model", "warning", "error"]),
  name: z.string().min(1),
  detail: z.string().optional(),
});

export const BudgetSchema = z.object({
  modelCalls: z.number().int().nonnegative(),
  maxModelCalls: z.number().int().positive(),
  tokensUsed: z.number().int().nonnegative(),
  maxTokens: z.number().int().positive(),
  reflectionCount: z.number().int().nonnegative(),
  maxReflections: z.number().int().nonnegative(),
  exhausted: z.boolean(),
});

export const SummarySchema = z.object({
  total: z.number().int().nonnegative(),
  supported: z.number().int().nonnegative(),
  contradicted: z.number().int().nonnegative(),
  insufficient: z.number().int().nonnegative(),
});

export const ReportInputSchema = z.object({
  title: z.string(),
  baseSha: z.string().min(1),
  headSha: z.string().min(1),
  prUrl: z.string().url().optional(),
  bodySha256: z.string().min(1).optional(),
});

function countClaims(claims: Array<Pick<Claim, "status">>): Summary {
  let supported = 0;
  let contradicted = 0;
  let insufficient = 0;
  for (const claim of claims) {
    if (claim.status === "supported") {
      supported += 1;
    } else if (claim.status === "contradicted") {
      contradicted += 1;
    } else {
      insufficient += 1;
    }
  }
  return {
    total: claims.length,
    supported,
    contradicted,
    insufficient,
  };
}

export const ReviewReportSchema = z
  .object({
    schemaVersion: z.literal("1"),
    generator: z.object({
      name: z.literal("proofpr"),
      version: z.string().min(1),
    }),
    input: ReportInputSchema,
    summary: SummarySchema,
    claims: z.array(ClaimSchema),
    warnings: z.array(z.string()),
    budget: BudgetSchema,
    trace: z.array(TraceEventSchema),
  })
  .superRefine((report, context) => {
    const counts = countClaims(report.claims);
    if (
      report.summary.total !== counts.total ||
      report.summary.supported !== counts.supported ||
      report.summary.contradicted !== counts.contradicted ||
      report.summary.insufficient !== counts.insufficient
    ) {
      context.addIssue({
        code: "custom",
        path: ["summary"],
        message: "summary counts must match claims",
      });
    }
  });

export type ClaimKind = z.infer<typeof ClaimKindSchema>;
export type ClaimStatus = z.infer<typeof ClaimStatusSchema>;
export type Confidence = z.infer<typeof ConfidenceSchema>;
export type InsufficientReasonCode = z.infer<typeof InsufficientReasonCodeSchema>;
export type EvidenceRef = z.infer<typeof EvidenceRefSchema>;
export type InsufficientReason = z.infer<typeof InsufficientReasonSchema>;
export type Claim = z.infer<typeof ClaimSchema>;
export type TraceEvent = z.infer<typeof TraceEventSchema>;
export type BudgetSnapshot = z.infer<typeof BudgetSchema>;
export type Summary = z.infer<typeof SummarySchema>;
export type ReportInput = z.infer<typeof ReportInputSchema>;
export type ReviewReport = z.infer<typeof ReviewReportSchema>;

export type ParseReportResult =
  | { ok: true; report: ReviewReport }
  | { ok: false; error: string };

function formatIssues(error: z.ZodError): string {
  return error.issues
    .slice(0, 8)
    .map((issue) => {
      const path = issue.path.length > 0 ? issue.path.join(".") : "report";
      return `${path}: ${issue.message}`;
    })
    .join("; ");
}

/**
 * Parses and validates an unknown JSON string as a ProofPR ReviewReport.
 * Never throws; returns a safe, bounded error message on failure.
 */
export function parseReportJson(text: string): ParseReportResult {
  if (typeof text !== "string" || text.trim().length === 0) {
    return { ok: false, error: "Report JSON is empty." };
  }
  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch {
    return { ok: false, error: "Report is not valid JSON." };
  }
  const parsed = ReviewReportSchema.safeParse(data);
  if (!parsed.success) {
    return { ok: false, error: `Invalid report: ${formatIssues(parsed.error)}` };
  }
  return { ok: true, report: parsed.data };
}
