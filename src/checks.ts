import {
  classifyStatement,
  extractSymbolCandidates,
} from "./claims.js";
import { isDocPath, isTestPath, type ChangedFile } from "./diff.js";
import type { ReadOnlyTools } from "./tools.js";
import type {
  ClaimDraft,
  Confidence,
  InsufficientReasonCode,
} from "./schema.js";

export type DeterministicDecision =
  | "supported"
  | "needs_semantic"
  | "insufficient";

export interface EvidenceLocation {
  path: string;
  line?: number;
}

export interface DeterministicAssessment {
  claimId: string;
  decision: DeterministicDecision;
  locations: EvidenceLocation[];
  rationale: string;
  confidence: Confidence;
  reasonCode?: InsufficientReasonCode;
  reasonDetail?: string;
}

function firstAddedLine(file: ChangedFile): number | undefined {
  return file.addedLines.find((line) => line.content.trim().length > 0)?.line;
}

function errorDetail(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function assessClaim(
  claim: ClaimDraft,
  changedFiles: ChangedFile[],
  tools: ReadOnlyTools
): DeterministicAssessment {
  // Keep classification parity with extraction for callers that construct
  // claims directly instead of going through the heuristic extractor.
  const kind = claim.kind ?? classifyStatement(claim.quote);

  if (kind === "adds_tests") {
    const testFiles = changedFiles.filter(
      (file) => isTestPath(file.path) && file.status !== "deleted"
    );
    if (testFiles.length === 0) {
      return {
        claimId: claim.id,
        decision: "needs_semantic",
        locations: [],
        rationale: "No test file was added or modified in the PR diff.",
        confidence: "medium",
        reasonCode: "no_tests_in_diff",
      };
    }
    const target =
      testFiles.find((file) => firstAddedLine(file) !== undefined) ?? testFiles[0]!;
    const addedLine = firstAddedLine(target);
    return {
      claimId: claim.id,
      decision: "supported",
      locations: [
        {
          path: target.path,
          ...(addedLine !== undefined ? { line: addedLine } : {}),
        },
      ],
      rationale: `The PR changes test file ${target.path}.`,
      confidence: "high",
    };
  }

  if (kind === "adds_api") {
    const candidates = extractSymbolCandidates(claim.quote);
    if (candidates.length === 0) {
      return {
        claimId: claim.id,
        decision: "needs_semantic",
        locations: [],
        rationale:
          "The claim names no concrete symbol, path, or command to search for in the diff.",
        confidence: "low",
        reasonCode: "requires_semantic_review",
        reasonDetail: "No concrete identifier/path/flag was found in the claim quote.",
      };
    }

    const matches: EvidenceLocation[] = [];
    const matchedCandidates: string[] = [];
    for (const candidate of candidates) {
      const found = tools.searchSymbol(candidate);
      if (found.length > 0) {
        matchedCandidates.push(candidate);
        for (const match of found.slice(0, 2)) {
          if (matches.length < 3) {
            matches.push({ path: match.path, line: match.line });
          }
        }
      }
    }
    if (matches.length === 0) {
      return {
        claimId: claim.id,
        decision: "needs_semantic",
        locations: [],
        rationale: "No added line contained a concrete symbol/path/flag from the claim.",
        confidence: "medium",
        reasonCode: "symbol_not_in_added_lines",
        reasonDetail: `Searched added lines for: ${candidates.join(", ")}`,
      };
    }
    return {
      claimId: claim.id,
      decision: "supported",
      locations: matches,
      rationale: `Found ${matchedCandidates.join(", ")} in added lines of changed files.`,
      confidence: "high",
    };
  }

  if (kind === "updates_docs") {
    const docs = changedFiles.filter(
      (file) => isDocPath(file.path) && file.status !== "deleted"
    );
    if (docs.length === 0) {
      return {
        claimId: claim.id,
        decision: "needs_semantic",
        locations: [],
        rationale: "No documentation file was added or modified in the PR diff.",
        confidence: "medium",
        reasonCode: "no_docs_in_diff",
      };
    }
    const target =
      docs.find((file) => firstAddedLine(file) !== undefined) ?? docs[0]!;
    const addedLine = firstAddedLine(target);
    return {
      claimId: claim.id,
      decision: "supported",
      locations: [
        {
          path: target.path,
          ...(addedLine !== undefined ? { line: addedLine } : {}),
        },
      ],
      rationale: `The PR changes documentation file ${target.path}.`,
      confidence: "high",
    };
  }

  if (kind === "refactor_only") {
    return {
      claimId: claim.id,
      decision: "needs_semantic",
      locations: [],
      rationale:
        "Refactor/rename claims require semantic equivalence analysis; deterministic rules cannot prove behavior preservation.",
      confidence: "low",
      reasonCode: "requires_semantic_review",
    };
  }

  if (kind === "fixes") {
    return {
      claimId: claim.id,
      decision: "needs_semantic",
      locations: [],
      rationale:
        "Fix claims require checking the described failure against the changed behavior; P1 rules only locate changed files.",
      confidence: "low",
      reasonCode: "requires_semantic_review",
    };
  }

  return {
    claimId: claim.id,
    decision: "needs_semantic",
    locations: [],
    rationale: "Claim type is not covered by deterministic P1 rules.",
    confidence: "low",
    reasonCode: "requires_semantic_review",
  };
}

export function runDeterministicChecks(
  claims: ClaimDraft[],
  tools: ReadOnlyTools
): DeterministicAssessment[] {
  let changedFiles: ChangedFile[];
  try {
    changedFiles = tools.listChangedFiles();
  } catch (error) {
    return claims.map((claim) => ({
      claimId: claim.id,
      decision: "insufficient" as const,
      locations: [],
      rationale: "Could not list changed files.",
      confidence: "low" as const,
      reasonCode: "tool_error" as const,
      reasonDetail: errorDetail(error),
    }));
  }

  return claims.map((claim) => {
    try {
      return assessClaim(claim, changedFiles, tools);
    } catch (error) {
      return {
        claimId: claim.id,
        decision: "insufficient" as const,
        locations: [],
        rationale: "A deterministic check failed while reading repository evidence.",
        confidence: "low" as const,
        reasonCode: "tool_error" as const,
        reasonDetail: errorDetail(error),
      };
    }
  });
}
