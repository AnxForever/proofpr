import {
  ReviewReportSchema,
  type Claim,
  type ReviewReport,
} from "./schema.js";

function escapeInlineCode(value: string): string {
  return value.replace(/`/g, "\\`").replace(/\r?\n/g, " ");
}

function renderClaim(claim: Claim, index: number): string {
  const lines: string[] = [];
  lines.push(`### ${index + 1}. \`${claim.status}\` — \`${claim.kind}\` (${claim.id})`);
  lines.push("");
  lines.push(`> ${claim.quote.replace(/\r?\n/g, "\n> ")}`);
  lines.push("");
  lines.push(`- Rationale: ${claim.rationale}`);
  lines.push(`- Confidence: ${claim.confidence}`);
  if (claim.reason) {
    const detail = claim.reason.detail ? ` — ${claim.reason.detail}` : "";
    lines.push(`- Reason: \`${claim.reason.code}\`${detail}`);
  }
  if (claim.evidence.length > 0) {
    lines.push("- Evidence:");
    for (const evidence of claim.evidence) {
      const range =
        evidence.lineStart === evidence.lineEnd
          ? `${evidence.path}:${evidence.lineStart}`
          : `${evidence.path}:${evidence.lineStart}-${evidence.lineEnd}`;
      lines.push(
        `  - \`${range}\` (commit \`${evidence.commitSha.slice(0, 12)}\`): \`${escapeInlineCode(
          evidence.quote
        )}\``
      );
    }
  }
  return lines.join("\n");
}

export function renderMarkdown(report: ReviewReport): string {
  const valid = ReviewReportSchema.parse(report);
  const lines: string[] = [];
  lines.push("# ProofPR Review Report");
  lines.push("");
  lines.push(`**PR:** ${valid.input.title || "(untitled)"}`);
  lines.push(
    `**Commit:** \`${valid.input.baseSha.slice(0, 12)}\` → \`${valid.input.headSha.slice(0, 12)}\``
  );
  if (valid.input.prUrl) {
    lines.push(`**PR URL:** ${valid.input.prUrl}`);
  }
  if (valid.input.bodySha256) {
    lines.push(`**Input body SHA-256:** \`${valid.input.bodySha256}\``);
  }
  lines.push("");
  lines.push("## Summary");
  lines.push("");
  lines.push("| Status | Count |");
  lines.push("| --- | ---: |");
  lines.push(`| supported | ${valid.summary.supported} |`);
  lines.push(`| contradicted | ${valid.summary.contradicted} |`);
  lines.push(`| insufficient_evidence | ${valid.summary.insufficient} |`);
  lines.push(`| total | ${valid.summary.total} |`);
  lines.push("");
  lines.push("## Claims");
  lines.push("");
  if (valid.claims.length === 0) {
    lines.push("_No verifiable claims were extracted._");
    lines.push("");
  } else {
    valid.claims.forEach((claim, index) => {
      lines.push(renderClaim(claim, index));
      lines.push("");
    });
  }
  lines.push("## Warnings");
  lines.push("");
  if (valid.warnings.length === 0) {
    lines.push("- none");
  } else {
    for (const warning of valid.warnings) {
      lines.push(`- ${warning}`);
    }
  }
  lines.push("");
  lines.push("## Budget");
  lines.push("");
  lines.push(
    `- Model calls: ${valid.budget.modelCalls}/${valid.budget.maxModelCalls}`
  );
  lines.push(`- Tokens: ${valid.budget.tokensUsed}/${valid.budget.maxTokens}`);
  lines.push(
    `- Reflections: ${valid.budget.reflectionCount}/${valid.budget.maxReflections}`
  );
  lines.push(`- Exhausted: ${valid.budget.exhausted ? "yes" : "no"}`);
  lines.push("");
  lines.push("## Trace");
  lines.push("");
  for (const event of valid.trace) {
    const detail = event.detail ? ` — ${event.detail}` : "";
    lines.push(`- ${event.type}: ${event.name}${detail}`);
  }
  lines.push("");
  return lines.join("\n");
}

export function renderJson(report: ReviewReport): string {
  return `${JSON.stringify(ReviewReportSchema.parse(report), null, 2)}\n`;
}

export function renderReport(
  report: ReviewReport,
  format: "markdown" | "json"
): string {
  return format === "json" ? renderJson(report) : renderMarkdown(report);
}
