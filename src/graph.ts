import { createHash } from "node:crypto";
import { BudgetTracker } from "./budget.js";
import type { DeterministicAssessment } from "./checks.js";
import { runDeterministicChecks } from "./checks.js";
import { extractHeuristicClaims } from "./claims.js";
import {
  downgradeForCitationFailure,
  validateClaimEvidence,
} from "./citations.js";
import { isDocPath, isTestPath } from "./diff.js";
import { buildEvidenceRefs } from "./evidence.js";
import type { RunJournal } from "./journal.js";
import { ModelOutputError } from "./llm-verifier.js";
import {
  ClaimDraftSchema,
  ClaimSchema,
  ReviewReportSchema,
  summarizeClaims,
  type Claim,
  type ClaimDraft,
  type InsufficientReasonCode,
  type ReviewReport,
} from "./schema.js";
import type { PrMeta, ReadOnlyTools } from "./tools.js";
import type {
  SemanticVerifier,
  VerificationChangedFile,
  VerificationRequest,
  VerificationResponse,
} from "./verifier.js";
import { UnconfiguredVerifier } from "./verifier.js";
import { PROOFP_R_VERSION } from "./version.js";

export interface ReviewOptions {
  tools: ReadOnlyTools;
  budget?: BudgetTracker;
  verifier?: SemanticVerifier;
  extractor?: (pr: PrMeta) => ClaimDraft[];
  maxClaims?: number;
}

interface ReviewState {
  tools: ReadOnlyTools;
  journal: RunJournal;
  budget: BudgetTracker;
  verifier: SemanticVerifier;
  extractor?: (pr: PrMeta) => ClaimDraft[];
  maxClaims: number;
  pr: PrMeta | null;
  drafts: ClaimDraft[];
  assessments: Map<string, DeterministicAssessment>;
  claimsById: Map<string, Claim>;
  semanticClaimIds: Set<string>;
  pendingReflectionIds: string[];
  reflectionFeedback: Map<string, string>;
}

const MAX_DEFAULT_CLAIMS = 12;

function errorDetail(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function clipDetail(detail: string): string {
  return detail.length > 240 ? `${detail.slice(0, 240)}…` : detail;
}

function toInsufficientClaim(
  current: Claim,
  code: InsufficientReasonCode,
  detail?: string,
  suffix?: string
): Claim {
  const rationale = suffix
    ? `${current.rationale} ${suffix}`
    : current.rationale;
  return ClaimSchema.parse({
    id: current.id,
    quote: current.quote,
    kind: current.kind,
    status: "insufficient_evidence",
    evidence: [],
    rationale,
    confidence: "low",
    reason: {
      code,
      ...(detail ? { detail: clipDetail(detail) } : {}),
    },
  });
}

function loadPrNode(state: ReviewState): void {
  state.journal.node("load_pr");
  state.pr = state.tools.getPr();
  if (!state.pr.title.trim() && !state.pr.body.trim()) {
    state.journal.warn("empty_pr_text");
  }
}

function extractClaimsNode(state: ReviewState): void {
  state.journal.node("extract_claims");
  if (!state.pr) {
    throw new Error("load_pr must run before extract_claims");
  }
  const raw = state.extractor
    ? state.extractor(state.pr)
    : extractHeuristicClaims(state.pr, { maxClaims: state.maxClaims });
  state.drafts = raw
    .map((draft) => ClaimDraftSchema.parse(draft))
    .slice(0, state.maxClaims);
  if (state.drafts.length === 0) {
    state.journal.warn("no_claims_extracted");
  }
}

function checkDeterministicNode(state: ReviewState): void {
  state.journal.node("check_deterministic");
  const assessments = runDeterministicChecks(state.drafts, state.tools);
  state.assessments = new Map(
    assessments.map((assessment) => [assessment.claimId, assessment])
  );
}

function gatherEvidenceNode(state: ReviewState): void {
  state.journal.node("gather_evidence");
  if (!state.pr) {
    throw new Error("load_pr must run before gather_evidence");
  }
  const pr = state.pr;
  for (const draft of state.drafts) {
    const assessment = state.assessments.get(draft.id);
    if (!assessment) {
      throw new Error(`missing deterministic assessment for ${draft.id}`);
    }

    let claim: Claim;
    if (assessment.decision === "supported") {
      const built = buildEvidenceRefs(assessment.locations, state.tools, pr.headSha);
      if (built.ok) {
        claim = ClaimSchema.parse({
          ...draft,
          status: "supported",
          evidence: built.evidence,
          rationale: assessment.rationale,
          confidence: assessment.confidence,
        });
      } else {
        claim = ClaimSchema.parse({
          ...draft,
          status: "insufficient_evidence",
          evidence: [],
          rationale: `${assessment.rationale} Could not build evidence: ${built.detail}`,
          confidence: "low",
          reason: {
            code: built.code,
            detail: clipDetail(built.detail),
          },
        });
      }
    } else if (assessment.decision === "insufficient") {
      claim = ClaimSchema.parse({
        ...draft,
        status: "insufficient_evidence",
        evidence: [],
        rationale: assessment.rationale,
        confidence: assessment.confidence,
        reason: {
          code: assessment.reasonCode ?? "tool_error",
          ...(assessment.reasonDetail
            ? { detail: clipDetail(assessment.reasonDetail) }
            : {}),
        },
      });
    } else {
      state.semanticClaimIds.add(draft.id);
      claim = ClaimSchema.parse({
        ...draft,
        status: "insufficient_evidence",
        evidence: [],
        rationale: assessment.rationale,
        confidence: assessment.confidence,
        reason: {
          code: assessment.reasonCode ?? "requires_semantic_review",
          ...(assessment.reasonDetail
            ? { detail: clipDetail(assessment.reasonDetail) }
            : {}),
        },
      });
    }
    state.claimsById.set(draft.id, claim);
  }
}

const MAX_EXCERPT_LINES_PER_FILE = 30;

function changedFileSummaries(tools: ReadOnlyTools): VerificationChangedFile[] {
  try {
    return tools.listChangedFiles().map((file) => ({
      path: file.path,
      status: file.status,
      isTest: isTestPath(file.path),
      isDoc: isDocPath(file.path),
      additions: file.addedLines.length,
      deletions: file.removedLines.length,
      addedLines: file.addedLines.slice(0, MAX_EXCERPT_LINES_PER_FILE),
      removedLines: file.removedLines.slice(0, MAX_EXCERPT_LINES_PER_FILE),
    }));
  } catch {
    return [];
  }
}

function buildVerificationRequest(
  state: ReviewState,
  draft: ClaimDraft,
  assessment: DeterministicAssessment | undefined,
  reflectionFeedback?: string
): VerificationRequest {
  if (!state.pr) {
    throw new Error("load_pr must run before verify_claims");
  }
  const request: VerificationRequest = {
    pr: state.pr,
    claim: draft,
    changedFiles: changedFileSummaries(state.tools),
  };
  if (assessment?.reasonCode) {
    request.deterministicReason = {
      code: assessment.reasonCode,
      ...(assessment.reasonDetail
        ? { detail: clipDetail(assessment.reasonDetail) }
        : {}),
    };
  }
  if (reflectionFeedback) {
    request.reflectionFeedback = reflectionFeedback;
  }
  return request;
}

function applyVerificationResponse(
  state: ReviewState,
  claimId: string,
  response: VerificationResponse
): void {
  const current = state.claimsById.get(claimId);
  if (!current) {
    return;
  }
  if (response.claimId !== claimId) {
    state.claimsById.set(
      claimId,
      toInsufficientClaim(
        current,
        "invalid_model_output",
        `response claimId ${response.claimId} does not match ${claimId}`
      )
    );
    return;
  }

  const reason =
    response.status === "insufficient_evidence"
      ? response.reason ?? {
          code:
            response.error === "not_configured"
              ? "semantic_verifier_not_configured"
              : "semantic_verifier_error",
          ...(response.rationale
            ? { detail: clipDetail(response.rationale) }
            : {}),
        }
      : undefined;

  const candidate = {
    id: current.id,
    quote: current.quote,
    kind: current.kind,
    status: response.status,
    evidence: response.evidence,
    rationale: response.rationale,
    confidence: response.confidence,
    ...(reason ? { reason } : {}),
  };

  try {
    state.claimsById.set(claimId, ClaimSchema.parse(candidate));
  } catch (error) {
    state.claimsById.set(
      claimId,
      toInsufficientClaim(
        current,
        "invalid_model_output",
        errorDetail(error),
        "Semantic verifier returned output that violated the claim schema."
      )
    );
  }
}

async function callVerifier(
  state: ReviewState,
  claimId: string,
  request: VerificationRequest,
  label: "verify" | "reflect"
): Promise<void> {
  const current = state.claimsById.get(claimId);
  if (!current) {
    return;
  }
  state.journal.model(state.verifier.name, `${label} ${claimId}`);
  let response: VerificationResponse;
  try {
    response = await state.verifier.verify(request);
  } catch (error) {
    const tokensUsed =
      error instanceof ModelOutputError ? error.tokensUsed : 0;
    state.budget.recordModelCall(tokensUsed);
    const invalidOutput = error instanceof ModelOutputError;
    const code = invalidOutput
      ? "invalid_model_output"
      : "semantic_verifier_error";
    state.journal.error(
      invalidOutput ? "invalid_model_output" : "semantic_verifier_error",
      errorDetail(error)
    );
    state.claimsById.set(
      claimId,
      toInsufficientClaim(
        current,
        code,
        errorDetail(error),
        invalidOutput
          ? "Semantic verifier returned invalid output."
          : "Semantic verifier threw an error."
      )
    );
    return;
  }
  const tokensUsed =
    typeof response.tokensUsed === "number" ? response.tokensUsed : 0;
  state.budget.recordModelCall(tokensUsed);
  applyVerificationResponse(state, claimId, response);
}

async function verifyClaimsNode(state: ReviewState): Promise<void> {
  state.journal.node("verify_claims");
  for (const draft of state.drafts) {
    if (!state.semanticClaimIds.has(draft.id)) {
      continue;
    }
    if (!state.verifier.available) {
      continue;
    }
    const current = state.claimsById.get(draft.id);
    if (!current) {
      continue;
    }
    if (!state.budget.canCallModel()) {
      state.claimsById.set(
        draft.id,
        toInsufficientClaim(
          current,
          "budget_exhausted",
          `Model call budget exhausted before verifying ${draft.id}.`
        )
      );
      state.journal.warn(`budget_exhausted:${draft.id}`);
      continue;
    }
    const assessment = state.assessments.get(draft.id);
    const request = buildVerificationRequest(state, draft, assessment);
    await callVerifier(state, draft.id, request, "verify");
  }
}

function verifyCitationsNode(state: ReviewState): void {
  state.journal.node("verify_citations");
  if (!state.pr) {
    throw new Error("load_pr must run before verify_citations");
  }
  state.pendingReflectionIds = [];
  const headSha = state.pr.headSha;

  for (const draft of state.drafts) {
    const claim = state.claimsById.get(draft.id);
    if (!claim || claim.status === "insufficient_evidence") {
      continue;
    }
    const check = validateClaimEvidence(claim, state.tools, headSha);
    if (check.valid) {
      continue;
    }
    const detail = check.detail ?? "invalid citation";
    if (
      state.semanticClaimIds.has(claim.id) &&
      state.budget.canReflect() &&
      state.budget.canCallModel()
    ) {
      state.pendingReflectionIds.push(claim.id);
      state.reflectionFeedback.set(claim.id, detail);
      continue;
    }
    state.claimsById.set(claim.id, downgradeForCitationFailure(claim, detail));
    state.journal.warn(`citation_invalid:${claim.id}:${clipDetail(detail)}`);
  }
}

async function reflectNode(state: ReviewState): Promise<void> {
  state.journal.node("reflect");
  state.budget.recordReflection();
  for (const claimId of state.pendingReflectionIds) {
    const draft = state.drafts.find((candidate) => candidate.id === claimId);
    const current = state.claimsById.get(claimId);
    if (!draft || !current) {
      continue;
    }
    if (!state.budget.canCallModel()) {
      state.claimsById.set(
        claimId,
        toInsufficientClaim(
          current,
          "budget_exhausted",
          `Reflection skipped for ${claimId}: model call budget exhausted.`
        )
      );
      state.journal.warn(`budget_exhausted:reflect:${claimId}`);
      continue;
    }
    const assessment = state.assessments.get(claimId);
    const feedback = `Previous evidence failed citation validation: ${
      state.reflectionFeedback.get(claimId) ?? "invalid citation"
    }`;
    const request = buildVerificationRequest(state, draft, assessment, feedback);
    await callVerifier(state, claimId, request, "reflect");
  }
  state.pendingReflectionIds = [];
}

function reportNode(state: ReviewState): ReviewReport {
  state.journal.node("report");
  if (!state.pr) {
    throw new Error("load_pr must run before report");
  }
  const pr = state.pr;
  const claims: Claim[] = state.drafts.map((draft) => {
    const claim = state.claimsById.get(draft.id);
    if (!claim) {
      throw new Error(`missing final claim for ${draft.id}`);
    }
    return claim;
  });
  const input: ReviewReport["input"] = {
    title: pr.title,
    baseSha: pr.baseSha,
    headSha: pr.headSha,
    bodySha256: createHash("sha256").update(pr.body).digest("hex"),
  };
  if (pr.prUrl) {
    input.prUrl = pr.prUrl;
  }
  const report = {
    schemaVersion: "1" as const,
    generator: { name: "proofpr" as const, version: PROOFP_R_VERSION },
    input,
    summary: summarizeClaims(claims),
    claims,
    warnings: state.journal.snapshotWarnings(),
    budget: state.budget.snapshot(),
    trace: state.journal.snapshotEvents(),
  };
  return ReviewReportSchema.parse(report);
}

export async function runReview(options: ReviewOptions): Promise<ReviewReport> {
  const journal = options.tools.journalRef;
  const state: ReviewState = {
    tools: options.tools,
    journal,
    budget: options.budget ?? new BudgetTracker(),
    verifier: options.verifier ?? new UnconfiguredVerifier(),
    ...(options.extractor ? { extractor: options.extractor } : {}),
    maxClaims: options.maxClaims ?? MAX_DEFAULT_CLAIMS,
    pr: null,
    drafts: [],
    assessments: new Map(),
    claimsById: new Map(),
    semanticClaimIds: new Set(),
    pendingReflectionIds: [],
    reflectionFeedback: new Map(),
  };

  loadPrNode(state);
  extractClaimsNode(state);
  checkDeterministicNode(state);
  gatherEvidenceNode(state);
  await verifyClaimsNode(state);
  verifyCitationsNode(state);
  if (state.pendingReflectionIds.length > 0) {
    await reflectNode(state);
    verifyCitationsNode(state);
  }
  return reportNode(state);
}
