import type { EvidenceLocation } from "./checks.js";
import { firstNonEmptyLine, splitFileLines } from "./paths.js";
import type { EvidenceRef } from "./schema.js";
import type { ReadOnlyTools } from "./tools.js";

export interface EvidenceBuildSuccess {
  ok: true;
  evidence: EvidenceRef[];
}

export interface EvidenceBuildFailure {
  ok: false;
  code: "empty_evidence_file" | "line_out_of_range" | "tool_error";
  detail: string;
}

export type EvidenceBuildResult = EvidenceBuildSuccess | EvidenceBuildFailure;

function errorDetail(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/**
 * Turns deterministic locations into citation-checkable references.
 * A reference is only emitted when the cited line exists and is non-empty;
 * final quote substring validation happens in citations.ts.
 */
export function buildEvidenceRefs(
  locations: EvidenceLocation[],
  tools: ReadOnlyTools,
  headSha: string
): EvidenceBuildResult {
  const evidence: EvidenceRef[] = [];
  let lastFailure: EvidenceBuildFailure | null = null;

  for (const location of locations) {
    let content: string;
    try {
      content = tools.readFile(location.path);
    } catch (error) {
      lastFailure = {
        ok: false,
        code: "tool_error",
        detail: errorDetail(error),
      };
      continue;
    }
    const lines = splitFileLines(content);
    const lineNumber = location.line ?? firstNonEmptyLine(lines);
    if (lineNumber === null) {
      lastFailure = {
        ok: false,
        code: "empty_evidence_file",
        detail: `${location.path} has no non-empty line to cite`,
      };
      continue;
    }
    if (lineNumber < 1 || lineNumber > lines.length) {
      lastFailure = {
        ok: false,
        code: "line_out_of_range",
        detail: `${location.path}:${lineNumber} is outside 1..${lines.length}`,
      };
      continue;
    }
    const quote = lines[lineNumber - 1]?.trim() ?? "";
    if (!quote) {
      lastFailure = {
        ok: false,
        code: "empty_evidence_file",
        detail: `${location.path}:${lineNumber} is blank`,
      };
      continue;
    }
    evidence.push({
      path: location.path,
      lineStart: lineNumber,
      lineEnd: lineNumber,
      quote,
      commitSha: headSha,
    });
  }

  if (evidence.length > 0) {
    return { ok: true, evidence };
  }
  return (
    lastFailure ?? {
      ok: false,
      code: "empty_evidence_file",
      detail: "no evidence location was provided",
    }
  );
}
