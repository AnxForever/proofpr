import { describe, expect, it } from "vitest";
import { runDeterministicChecks } from "../src/checks.js";
import type { ChangedFile } from "../src/diff.js";
import type { ClaimDraft } from "../src/schema.js";
import { RunJournal } from "../src/journal.js";
import { ReadOnlyTools } from "../src/tools.js";
import {
  FakeRepository,
  makeAddedFile,
  makeChangedFile,
  makePr,
} from "./helpers.js";

function makeHarness(options: {
  files?: Record<string, string>;
  changedFiles?: ChangedFile[];
  failChangedFiles?: boolean;
}) {
  const repo = new FakeRepository({
    pr: makePr(),
    files: options.files,
    changedFiles: options.changedFiles,
    failChangedFiles: options.failChangedFiles,
  });
  const journal = new RunJournal();
  const tools = new ReadOnlyTools(repo, journal);
  return { tools, journal, repo };
}

function draft(kind: ClaimDraft["kind"], quote: string): ClaimDraft {
  return { id: "claim-1", quote, kind };
}

describe("runDeterministicChecks", () => {
  it("supports adds_tests when a test file is changed", () => {
    const { tools } = makeHarness({
      files: { "tests/a.test.ts": "test('a', () => {})\n" },
      changedFiles: [makeAddedFile("tests/a.test.ts", ["test('a', () => {})"])],
    });
    const [result] = runDeterministicChecks(
      [draft("adds_tests", "Adds tests for parser")],
      tools
    );
    expect(result?.decision).toBe("supported");
    expect(result?.locations).toEqual([{ path: "tests/a.test.ts", line: 1 }]);
  });

  it("marks adds_tests needs_semantic when no test file changed", () => {
    const { tools } = makeHarness({
      files: { "src/a.ts": "export const x = 1;\n" },
      changedFiles: [makeAddedFile("src/a.ts", ["export const x = 1;"])],
    });
    const [result] = runDeterministicChecks(
      [draft("adds_tests", "Adds tests for parser")],
      tools
    );
    expect(result?.decision).toBe("needs_semantic");
    expect(result?.reasonCode).toBe("no_tests_in_diff");
  });

  it("ignores deleted test files for adds_tests", () => {
    const { tools } = makeHarness({
      changedFiles: [
        makeChangedFile({ path: "tests/old.test.ts", status: "deleted" }),
      ],
    });
    const [result] = runDeterministicChecks(
      [draft("adds_tests", "Adds unit tests")],
      tools
    );
    expect(result?.reasonCode).toBe("no_tests_in_diff");
  });

  it("supports adds_api when a candidate symbol appears in added lines", () => {
    const { tools } = makeHarness({
      files: { "src/api.ts": "export function getUser() {}\n" },
      changedFiles: [
        makeAddedFile("src/api.ts", ["export function getUser() {}"]),
      ],
    });
    const [result] = runDeterministicChecks(
      [draft("adds_api", "Add API endpoint `getUser`")],
      tools
    );
    expect(result?.decision).toBe("supported");
    expect(result?.locations).toEqual([{ path: "src/api.ts", line: 1 }]);
  });

  it("marks adds_api needs_semantic when symbol is absent from added lines", () => {
    const { tools } = makeHarness({
      files: { "src/api.ts": "export function other() {}\n" },
      changedFiles: [
        makeAddedFile("src/api.ts", ["export function other() {}"]),
      ],
    });
    const [result] = runDeterministicChecks(
      [draft("adds_api", "Add API endpoint `getUser`")],
      tools
    );
    expect(result?.decision).toBe("needs_semantic");
    expect(result?.reasonCode).toBe("symbol_not_in_added_lines");
  });

  it("marks generic API claims as requiring semantic review", () => {
    const { tools } = makeHarness({
      changedFiles: [makeAddedFile("src/api.ts", ["export const api = 1;"])],
    });
    const [result] = runDeterministicChecks(
      [draft("adds_api", "Add new API endpoint")],
      tools
    );
    expect(result?.decision).toBe("needs_semantic");
    expect(result?.reasonCode).toBe("requires_semantic_review");
  });

  it("supports updates_docs when docs change", () => {
    const { tools } = makeHarness({
      files: { "README.md": "# Docs\n" },
      changedFiles: [makeAddedFile("README.md", ["# Docs"])],
    });
    const [result] = runDeterministicChecks(
      [draft("updates_docs", "Update README docs")],
      tools
    );
    expect(result?.decision).toBe("supported");
    expect(result?.locations).toEqual([{ path: "README.md", line: 1 }]);
  });

  it("marks updates_docs needs_semantic when no docs change", () => {
    const { tools } = makeHarness({
      changedFiles: [makeAddedFile("src/a.ts", ["const x = 1;"])],
    });
    const [result] = runDeterministicChecks(
      [draft("updates_docs", "Update README docs")],
      tools
    );
    expect(result?.decision).toBe("needs_semantic");
    expect(result?.reasonCode).toBe("no_docs_in_diff");
  });

  it.each([
    ["refactor_only", "Refactor parser only"],
    ["fixes", "Fix parser bug"],
    ["other", "Update architecture"],
  ] as const)("requires semantic review for %s", (kind, quote) => {
    const { tools } = makeHarness({
      changedFiles: [makeAddedFile("src/a.ts", ["const x = 1;"])],
    });
    const [result] = runDeterministicChecks([draft(kind, quote)], tools);
    expect(result?.decision).toBe("needs_semantic");
    expect(result?.reasonCode).toBe("requires_semantic_review");
  });

  it("returns tool_error assessments when changed files cannot be listed", () => {
    const { tools } = makeHarness({ failChangedFiles: true });
    const [result] = runDeterministicChecks(
      [draft("adds_tests", "Adds tests")],
      tools
    );
    expect(result?.decision).toBe("insufficient");
    expect(result?.reasonCode).toBe("tool_error");
  });
});
