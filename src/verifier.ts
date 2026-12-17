import type {
  ClaimDraft,
  ClaimStatus,
  Confidence,
  EvidenceRef,
  InsufficientReason,
  InsufficientReasonCode,
} from "./schema.js";
import type { PrMeta } from "./tools.js";

export interface VerificationLine {
  line: number;
  content: string;
}

export interface VerificationChangedFile {
  path: string;
  status: string;
  isTest: boolean;
  isDoc: boolean;
  additions: number;
  deletions: number;
  /** Bounded excerpts of added/removed lines for semantic verification context. */
  addedLines: VerificationLine[];
  removedLines: VerificationLine[];
}

export interface VerificationRequest {
  pr: PrMeta;
  claim: ClaimDraft;
  changedFiles: VerificationChangedFile[];
  deterministicReason?: {
    code: InsufficientReasonCode;
    detail?: string;
  };
  reflectionFeedback?: string;
}

export interface VerificationResponse {
  claimId: string;
  status: ClaimStatus;
  evidence: EvidenceRef[];
  rationale: string;
  confidence: Confidence;
  reason?: InsufficientReason;
  tokensUsed?: number;
  error?: string;
}

export interface SemanticVerifier {
  readonly name: string;
  readonly available: boolean;
  verify(request: VerificationRequest): Promise<VerificationResponse>;
}

export class UnconfiguredVerifier implements SemanticVerifier {
  readonly name = "unconfigured";
  readonly available = false;

  async verify(request: VerificationRequest): Promise<VerificationResponse> {
    return {
      claimId: request.claim.id,
      status: "insufficient_evidence",
      evidence: [],
      rationale: "No semantic verifier is configured in this offline P1 run.",
      confidence: "low",
      error: "not_configured",
    };
  }
}

export type ScriptedResponder = (
  request: VerificationRequest
) => VerificationResponse | Promise<VerificationResponse>;

/**
 * Offline deterministic model used by tests (and P1 demos) to exercise
 * verification and reflection without network access.
 */
export class ScriptedModel implements SemanticVerifier {
  readonly name = "scripted-model";
  readonly available = true;
  readonly calls: VerificationRequest[] = [];

  constructor(private readonly responder: ScriptedResponder) {}

  async verify(request: VerificationRequest): Promise<VerificationResponse> {
    this.calls.push(request);
    return this.responder(request);
  }
}
