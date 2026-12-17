import { describe, expect, it } from "vitest";
import {
  downgradeForCitationFailure,
  validateClaimEvidence,
  validateEvidenceRef,
} from "../src/citations.js";
import { buildEvidenceRefs } from "../src/evidence.js";
import { RunJournal } from "../src/journal.js";
import type { Claim, EvidenceRef } from "../src/schema.js";
import { ReadOnlyTools } from "../src/tools.js";
import { FakeRepository, HEAD_SHA, makePr } from "./helpers.js";

function makeTools(files: Record<string, string>) {
  const repo = new FakeRepository({ pr: makePr(), files });
  return new ReadOnlyTools(repo, new RunJournal());
}

function evidence(overrides: Partial<EvidenceRef> = {}): EvidenceRef {
  return {
    path: "src/foo.ts",
    lineStart: 1,
    lineEnd: 1,
    quote: "export function foo() {}",
    commitSha: HEAD_SHA,
    ...overrides,
  };
}

describe("validateEvidenceRef", () => {
  it("accepts a valid single-line citation", () => {
    const tools = makeTools({ "src/foo.ts": "export function foo() {}\n" });
    expect(validateEvidenceRef(evidence(), tools, HEAD_SHA)).toEqual({
      valid: true,
    });
  });

  it("accepts a valid multiline citation whose quote spans lines", () => {
    const tools = makeTools({
      "src/foo.ts": "line one\nline two\nline three\n",
    });
    const result = validateEvidenceRef(
      evidence({ lineStart: 1, lineEnd: 2, quote: "line one\nline two" }),
      tools,
      HEAD_SHA
    );
    expect(result.valid).toBe(true);
  });

  it("rejects a quote that is not in the cited file", () => {
    const tools = makeTools({ "src/foo.ts": "export function bar() {}\n" });
    const result = validateEvidenceRef(evidence(), tools, HEAD_SHA);
    expect(result.valid).toBe(false);
    expect(result.detail).toContain("quote is not present");
  });

  it("rejects out-of-range line numbers", () => {
    const tools = makeTools({ "src/foo.ts": "only one line\n" });
    const result = validateEvidenceRef(
      evidence({ lineStart: 2, lineEnd: 2 }),
      tools,
      HEAD_SHA
    );
    expect(result.valid).toBe(false);
    expect(result.detail).toContain("exceeds");
  });

  it("rejects a commit mismatch", () => {
    const tools = makeTools({ "src/foo.ts": "export function foo() {}\n" });
    const result = validateEvidenceRef(
      evidence({ commitSha: "0000000000000000000000000000000000000000" }),
      tools,
      HEAD_SHA
    );
    expect(result.valid).toBe(false);
    expect(result.detail).toContain("does not match head");
  });

  it("rejects a missing file", () => {
    const tools = makeTools({});
    const result = validateEvidenceRef(evidence(), tools, HEAD_SHA);
    expect(result.valid).toBe(false);
    expect(result.detail).toContain("cannot read");
  });

  it("rejects unsafe paths at validation time too", () => {
    const tools = makeTools({});
    const result = validateEvidenceRef(
      evidence({ path: "../secret.txt" }),
      tools,
      HEAD_SHA
    );
    expect(result.valid).toBe(false);
    expect(result.detail).toContain("unsafe path");
  });

  it("rejects inverted line ranges", () => {
    const tools = makeTools({ "src/foo.ts": "export function foo() {}\n" });
    const result = validateEvidenceRef(
      evidence({ lineStart: 2, lineEnd: 1 }),
      tools,
      HEAD_SHA
    );
    expect(result.valid).toBe(false);
    expect(result.detail).toContain("invalid line range");
  });
});

describe("validateClaimEvidence and downgrade", () => {
  const baseClaim: Claim = {
    id: "claim-1",
    quote: "Add API endpoint foo",
    kind: "adds_api",
    status: "supported",
    evidence: [evidence()],
    rationale: "Found foo in added lines.",
    confidence: "high",
  };

  it("validates a claim whose evidence closes", () => {
    const tools = makeTools({ "src/foo.ts": "export function foo() {}\n" });
    expect(validateClaimEvidence(baseClaim, tools, HEAD_SHA).valid).toBe(true);
  });

  it("treats insufficient_evidence claims as needing no citation", () => {
    const tools = makeTools({});
    const claim: Claim = {
      ...baseClaim,
      status: "insufficient_evidence",
      evidence: [],
      rationale: "Needs semantic review",
      confidence: "low",
      reason: { code: "requires_semantic_review" },
    };
    expect(validateClaimEvidence(claim, tools, HEAD_SHA).valid).toBe(true);
  });

  it("rejects supported claims with empty evidence", () => {
    const tools = makeTools({});
    const result = validateClaimEvidence(
      { ...baseClaim, evidence: [] },
      tools,
      HEAD_SHA
    );
    expect(result.valid).toBe(false);
    expect(result.detail).toContain("no evidence");
  });

  it("downgrades invalid claims and clears evidence", () => {
    const downgraded = downgradeForCitationFailure(
      baseClaim,
      "quote is not present"
    );
    expect(downgraded.status).toBe("insufficient_evidence");
    expect(downgraded.evidence).toEqual([]);
    expect(downgraded.reason?.code).toBe("citation_invalid");
    expect(downgraded.rationale).toContain("quote is not present");
  });
});

describe("buildEvidenceRefs", () => {
  it("builds evidence from an explicit line and trims the quote", () => {
    const tools = makeTools({ "src/foo.ts": "  export const x = 1;\nsecond\n" });
    const result = buildEvidenceRefs(
      [{ path: "src/foo.ts", line: 1 }],
      tools,
      HEAD_SHA
    );
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.evidence[0]?.quote).toBe("export const x = 1;");
    }
  });

  it("picks the first non-empty line when no line is given", () => {
    const tools = makeTools({ "README.md": "\n\n# Hello\n" });
    const result = buildEvidenceRefs([{ path: "README.md" }], tools, HEAD_SHA);
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.evidence[0]?.lineStart).toBe(3);
    }
  });

  it("fails with empty_evidence_file on empty files", () => {
    const tools = makeTools({ "tests/empty.test.ts": "" });
    const result = buildEvidenceRefs(
      [{ path: "tests/empty.test.ts" }],
      tools,
      HEAD_SHA
    );
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.code).toBe("empty_evidence_file");
    }
  });

  it("fails with line_out_of_range when the line does not exist", () => {
    const tools = makeTools({ "src/foo.ts": "one line\n" });
    const result = buildEvidenceRefs(
      [{ path: "src/foo.ts", line: 5 }],
      tools,
      HEAD_SHA
    );
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.code).toBe("line_out_of_range");
    }
  });

  it("fails with tool_error when reading fails", () => {
    const tools = makeTools({});
    const result = buildEvidenceRefs(
      [{ path: "src/missing.ts", line: 1 }],
      tools,
      HEAD_SHA
    );
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.code).toBe("tool_error");
    }
  });
});
