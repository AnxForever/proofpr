import { describe, expect, it } from "vitest";
import { extractHeuristicClaims, extractSymbolCandidates } from "../src/claims.js";
import { makePr } from "./helpers.js";

describe("extractHeuristicClaims", () => {
  it("extracts adds_api from an English title with an API term", () => {
    const claims = extractHeuristicClaims(
      makePr({ title: "Add new API endpoint", body: "" })
    );
    expect(claims).toHaveLength(1);
    expect(claims[0]?.kind).toBe("adds_api");
    expect(claims[0]?.quote).toBe("Add new API endpoint");
  });

  it("extracts adds_tests from Chinese text", () => {
    const claims = extractHeuristicClaims(
      makePr({ title: "feat: update parser", body: "- 新增单元测试覆盖解析器" })
    );
    expect(claims.some((claim) => claim.kind === "adds_tests")).toBe(true);
  });

  it("extracts adds_api from write/编写 CLI phrasing", () => {
    const english = extractHeuristicClaims(
      makePr({ title: "Write CLI flag parser", body: "" })
    );
    const chinese = extractHeuristicClaims(
      makePr({ title: "feat: update parser", body: "- 编写 CLI 参数" })
    );
    expect(english.some((claim) => claim.kind === "adds_api")).toBe(true);
    expect(chinese.some((claim) => claim.kind === "adds_api")).toBe(true);
  });

  it("does not classify schema changes as adds_api without add-like verbs", () => {
    const claims = extractHeuristicClaims(
      makePr({
        title: "Update runtime schema",
        body: "The output schema changes what clients see; the new output schema stays compact.",
      })
    );
    expect(claims.some((claim) => claim.kind === "adds_api")).toBe(false);
  });

  it("extracts adds_api from backticked API claim", () => {
    const claims = extractHeuristicClaims(
      makePr({
        title: "feat: expose command",
        body: "- Add API endpoint `getUser`",
      })
    );
    const bodyClaim = claims.find((claim) => claim.quote.includes("getUser"));
    expect(bodyClaim?.kind).toBe("adds_api");
    expect(bodyClaim?.quote).toBe("Add API endpoint `getUser`");
  });

  it("extracts updates_docs", () => {
    const claims = extractHeuristicClaims(
      makePr({ title: "Update README", body: "" })
    );
    expect(claims[0]?.kind).toBe("updates_docs");
  });

  it("extracts refactor_only", () => {
    const claims = extractHeuristicClaims(
      makePr({
        title: "Refactor parser",
        body: "- Refactor parser only, no behavior change",
      })
    );
    expect(claims[0]?.kind).toBe("refactor_only");
  });

  it("extracts fixes", () => {
    const claims = extractHeuristicClaims(
      makePr({ title: "Fix parser bug", body: "" })
    );
    expect(claims[0]?.kind).toBe("fixes");
  });

  it("extracts Chinese fixes and docs", () => {
    const claims = extractHeuristicClaims(
      makePr({
        title: "fix: 修复登录 bug",
        body: "- 更新 README 文档",
      })
    );
    expect(claims.map((claim) => claim.kind)).toEqual(["fixes", "updates_docs"]);
  });

  it("falls back to other for an unmatched title with an action verb", () => {
    const claims = extractHeuristicClaims(
      makePr({ title: "Update architecture", body: "" })
    );
    expect(claims[0]?.kind).toBe("other");
  });

  it("skips headings, code fences, empty lines, and short lines", () => {
    const claims = extractHeuristicClaims(
      makePr({
        title: "Add API endpoint",
        body: `# Heading
\`\`\`
Adds tests inside a code fence
\`\`\`
short
- Add unit tests for parser
`,
      })
    );
    expect(claims.some((claim) => claim.quote.includes("code fence"))).toBe(false);
    expect(claims.some((claim) => claim.kind === "adds_tests")).toBe(true);
  });

  it("deduplicates repeated statements", () => {
    const claims = extractHeuristicClaims(
      makePr({
        title: "Adds tests for parser",
        body: "- Adds tests for parser\n- Adds tests for parser",
      })
    );
    expect(claims).toHaveLength(1);
  });

  it("respects maxClaims", () => {
    const body = Array.from(
      { length: 10 },
      (_, index) => `- Adds tests for case ${index}`
    ).join("\n");
    const claims = extractHeuristicClaims(makePr({ title: "", body }), {
      maxClaims: 3,
    });
    expect(claims).toHaveLength(3);
  });

  it("returns [] for an empty PR", () => {
    expect(extractHeuristicClaims(makePr({ title: "", body: "" }))).toEqual([]);
  });

  it("keeps every quote as a substring of the PR title or body", () => {
    const pr = makePr({
      title: "Add API endpoint `getUser`",
      body: "- Adds unit tests for parser\n- Update README docs",
    });
    const claims = extractHeuristicClaims(pr);
    for (const claim of claims) {
      expect(pr.title.includes(claim.quote) || pr.body.includes(claim.quote)).toBe(
        true
      );
    }
  });
});

describe("extractSymbolCandidates", () => {
  it("extracts backticked identifiers and ignores stopwords", () => {
    const candidates = extractSymbolCandidates(
      "Add API endpoint `getUser` for the new route"
    );
    expect(candidates).toContain("getUser");
    expect(candidates).not.toContain("API");
    expect(candidates).not.toContain("endpoint");
  });

  it("extracts paths, flags, and filenames", () => {
    const candidates = extractSymbolCandidates(
      "Add `--json` flag to src/cli.ts and update parser.test.ts"
    );
    expect(candidates).toContain("--json");
    expect(candidates).toContain("src/cli.ts");
    expect(candidates).toContain("parser.test.ts");
  });

  it("returns an empty list for generic prose", () => {
    expect(extractSymbolCandidates("Add new API endpoint")).toEqual([]);
  });

  it("limits results to 8 candidates", () => {
    const quote = Array.from({ length: 12 }, (_, index) => `\`symbol${index}\``).join(
      ", "
    );
    expect(extractSymbolCandidates(quote)).toHaveLength(8);
  });
});
