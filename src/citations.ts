import { splitFileLines, isSafeRepoPath } from "./paths.js";
import {
  ClaimSchema,
  type Claim,
  type EvidenceRef,
} from "./schema.js";
import type { ReadOnlyTools } from "./tools.js";

export interface CitationCheck {
  valid: boolean;
  detail?: string;
}

export function validateEvidenceRef(
  evidence: EvidenceRef,
  tools: ReadOnlyTools,
  expectedHeadSha: string
): CitationCheck {
  if (evidence.commitSha !== expectedHeadSha) {
    return {
      valid: false,
      detail: `commitSha ${evidence.commitSha} does not match head ${expectedHeadSha}`,
    };
  }
  if (!isSafeRepoPath(evidence.path)) {
    return { valid: false, detail: `unsafe path: ${evidence.path}` };
  }
  if (evidence.lineStart < 1 || evidence.lineEnd < evidence.lineStart) {
    return {
      valid: false,
      detail: `invalid line range ${evidence.lineStart}-${evidence.lineEnd}`,
    };
  }

  let content: string;
  try {
    content = tools.readFile(evidence.path);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    return { valid: false, detail: `cannot read ${evidence.path}: ${message}` };
  }
  const lines = splitFileLines(content);
  if (evidence.lineEnd > lines.length) {
    return {
      valid: false,
      detail: `lineEnd ${evidence.lineEnd} exceeds ${evidence.path} (${lines.length} lines)`,
    };
  }
  const selected = lines
    .slice(evidence.lineStart - 1, evidence.lineEnd)
    .join("\n");
  if (!selected.includes(evidence.quote)) {
    return {
      valid: false,
      detail: `quote is not present in ${evidence.path}:${evidence.lineStart}-${evidence.lineEnd}`,
    };
  }
  return { valid: true };
}

export function validateClaimEvidence(
  claim: Claim,
  tools: ReadOnlyTools,
  expectedHeadSha: string
): CitationCheck {
  if (claim.status === "insufficient_evidence") {
    return { valid: true };
  }
  if (claim.evidence.length === 0) {
    return { valid: false, detail: "supported/contradicted claim has no evidence" };
  }
  for (const evidence of claim.evidence) {
    const check = validateEvidenceRef(evidence, tools, expectedHeadSha);
    if (!check.valid) {
      return check;
    }
  }
  return { valid: true };
}

export function downgradeForCitationFailure(
  claim: Claim,
  detail: string
): Claim {
  const clipped = detail.length > 240 ? `${detail.slice(0, 240)}…` : detail;
  return ClaimSchema.parse({
    id: claim.id,
    quote: claim.quote,
    kind: claim.kind,
    status: "insufficient_evidence",
    evidence: [],
    rationale: `${claim.rationale} Citation validation failed: ${clipped}`,
    confidence: "low",
    reason: {
      code: "citation_invalid",
      detail: clipped,
    },
  });
}
