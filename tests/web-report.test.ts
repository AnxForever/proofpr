import { describe, expect, it } from "vitest";
import { reportKey } from "../apps/web/lib/report-key.js";
import {
  parseReportJson,
  type ReviewReport,
} from "../apps/web/lib/report-schema.js";
import {
  SAMPLE_REPORT,
  SAMPLE_REPORT_TITLE,
} from "../apps/web/lib/sample-report.js";

function cloneSample(): ReviewReport {
  return structuredClone(SAMPLE_REPORT);
}

describe("sample report", () => {
  it("is clearly marked as sample/demo data and not a benchmark", () => {
    const title = SAMPLE_REPORT_TITLE.toLowerCase();
    expect(title).toContain("sample");
    expect(title).toContain("demo");
    expect(title).toContain("not a benchmark");
    expect(SAMPLE_REPORT.warnings.join(" ").toLowerCase()).toContain("sample");
  });

  it("covers supported, contradicted, and insufficient_evidence claims", () => {
    const statuses = SAMPLE_REPORT.claims.map((claim) => claim.status).sort();
    expect(statuses).toEqual([
      "contradicted",
      "insufficient_evidence",
      "supported",
    ]);
    expect(SAMPLE_REPORT.claims.length).toBeGreaterThanOrEqual(3);

    const supported = SAMPLE_REPORT.claims.find(
      (claim) => claim.status === "supported"
    );
    expect(supported?.evidence.length).toBeGreaterThan(0);
    expect(supported?.evidence[0]?.path).toBeTruthy();
    expect(supported?.evidence[0]?.quote).toBeTruthy();
    expect(supported?.evidence[0]?.commitSha).toBeTruthy();

    const contradicted = SAMPLE_REPORT.claims.find(
      (claim) => claim.status === "contradicted"
    );
    expect(contradicted?.evidence.length).toBeGreaterThan(0);

    const insufficient = SAMPLE_REPORT.claims.find(
      (claim) => claim.status === "insufficient_evidence"
    );
    expect(insufficient?.reason?.code).toBeTruthy();
  });
});

describe("parseReportJson", () => {
  it("parses the sample report and exposes usable summary data", () => {
    const result = parseReportJson(JSON.stringify(SAMPLE_REPORT));
    expect(result.ok).toBe(true);
    if (!result.ok) {
      return;
    }
    expect(result.report.schemaVersion).toBe("1");
    expect(result.report.claims).toHaveLength(SAMPLE_REPORT.claims.length);
    expect(result.report.summary).toEqual({
      total: 3,
      supported: 1,
      contradicted: 1,
      insufficient: 1,
    });
    expect(result.report.budget.maxModelCalls).toBeGreaterThan(0);
    expect(result.report.trace.length).toBeGreaterThan(0);
  });

  it("rejects empty or malformed JSON", () => {
    expect(parseReportJson("").ok).toBe(false);
    expect(parseReportJson("   ").ok).toBe(false);
    const malformed = parseReportJson("{ not json");
    expect(malformed.ok).toBe(false);
    if (!malformed.ok) {
      expect(malformed.error.length).toBeGreaterThan(0);
    }
  });

  it("rejects a report missing required top-level fields", () => {
    const { claims: _claims, ...withoutClaims } = cloneSample();
    const noClaims = parseReportJson(JSON.stringify(withoutClaims));
    expect(noClaims.ok).toBe(false);

    const { summary: _summary, ...withoutSummary } = cloneSample();
    const noSummary = parseReportJson(JSON.stringify(withoutSummary));
    expect(noSummary.ok).toBe(false);

    const wrongVersion = { ...cloneSample(), schemaVersion: "2" };
    expect(parseReportJson(JSON.stringify(wrongVersion)).ok).toBe(false);

    const wrongGenerator = {
      ...cloneSample(),
      generator: { name: "other", version: "1.0.0" },
    };
    expect(parseReportJson(JSON.stringify(wrongGenerator)).ok).toBe(false);
  });

  it("rejects summary counts that disagree with the claims", () => {
    const report = cloneSample();
    report.summary.supported = 2;
    const result = parseReportJson(JSON.stringify(report));
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.error).toContain("summary");
    }
  });

  it("rejects supported or contradicted claims without evidence", () => {
    for (const status of ["supported", "contradicted"] as const) {
      const report = cloneSample();
      const claim = report.claims.find((item) => item.status === status);
      if (!claim) {
        throw new Error(`missing sample ${status} claim`);
      }
      claim.evidence = [];
      const result = parseReportJson(JSON.stringify(report));
      expect(result.ok).toBe(false);
    }
  });

  it("rejects insufficient_evidence claims without a reason", () => {
    const report = cloneSample();
    const claim = report.claims.find(
      (item) => item.status === "insufficient_evidence"
    );
    if (!claim) {
      throw new Error("missing sample insufficient claim");
    }
    delete claim.reason;
    const result = parseReportJson(JSON.stringify(report));
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.error).toContain("reason");
    }
  });

  it("rejects invalid evidence references", () => {
    const cases: Array<(evidence: ReviewReport["claims"][number]["evidence"][number]) => void> = [
      (evidence) => {
        evidence.path = "../secret.txt";
      },
      (evidence) => {
        evidence.path = "/etc/passwd";
      },
      (evidence) => {
        evidence.quote = "";
      },
      (evidence) => {
        evidence.lineStart = 0;
      },
      (evidence) => {
        evidence.lineStart = 5;
        evidence.lineEnd = 2;
      },
      (evidence) => {
        evidence.commitSha = "";
      },
    ];
    for (const mutate of cases) {
      const report = cloneSample();
      const claim = report.claims.find((item) => item.status === "supported");
      if (!claim) {
        throw new Error("missing sample supported claim");
      }
      const evidence = claim.evidence[0];
      if (!evidence) {
        throw new Error("missing sample evidence");
      }
      mutate(evidence);
      const result = parseReportJson(JSON.stringify(report));
      expect(result.ok).toBe(false);
    }
  });

  it("computes a deterministic report key that changes when the report changes", () => {
    const first = reportKey(SAMPLE_REPORT);
    expect(first).toBe(reportKey(structuredClone(SAMPLE_REPORT)));
    expect(first.length).toBeGreaterThan(0);
    const changed = cloneSample();
    changed.input.title = "A different PR title";
    expect(reportKey(changed)).not.toBe(first);
  });

  it("rejects unknown claim kinds and statuses", () => {
    const badKind = cloneSample();
    const claim = badKind.claims[0];
    if (!claim) {
      throw new Error("missing sample claim");
    }
    Object.assign(claim, { kind: "made_up_kind" });
    expect(parseReportJson(JSON.stringify(badKind)).ok).toBe(false);

    const badStatus = cloneSample();
    const second = badStatus.claims[0];
    if (!second) {
      throw new Error("missing sample claim");
    }
    Object.assign(second, { status: "maybe" });
    expect(parseReportJson(JSON.stringify(badStatus)).ok).toBe(false);
  });
});
