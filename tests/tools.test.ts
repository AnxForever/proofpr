import { describe, expect, it } from "vitest";
import type { ChangedFile } from "../src/diff.js";
import { RunJournal } from "../src/journal.js";
import {
  ALLOWED_TOOL_NAMES,
  ReadOnlyTools,
  ToolAccessError,
  ToolExecutionError,
} from "../src/tools.js";
import { FakeRepository, makeAddedFile, makeChangedFile } from "./helpers.js";

function makeHarness(options: {
  files?: Record<string, string>;
  changedFiles?: ChangedFile[];
  failReadPaths?: string[];
  maxChangedFiles?: number;
  maxSearchResults?: number;
}) {
  const repo = new FakeRepository({
    files: options.files,
    changedFiles: options.changedFiles,
    failReadPaths: options.failReadPaths,
  });
  const journal = new RunJournal();
  const tools = new ReadOnlyTools(repo, journal, {
    ...(options.maxChangedFiles !== undefined
      ? { maxChangedFiles: options.maxChangedFiles }
      : {}),
    ...(options.maxSearchResults !== undefined
      ? { maxSearchResults: options.maxSearchResults }
      : {}),
  });
  return { repo, journal, tools };
}

describe("ReadOnlyTools", () => {
  it("returns PR metadata and records get_pr trace", () => {
    const { journal, tools } = makeHarness({});
    const pr = tools.getPr();
    expect(pr.headSha).toBe("2222222222222222222222222222222222222222");
    expect(journal.snapshotEvents()).toEqual([
      { type: "tool", name: "get_pr", detail: `${pr.baseSha}..${pr.headSha}` },
    ]);
  });

  it("reads files and records read_file trace", () => {
    const { journal, tools } = makeHarness({
      files: { "src/foo.ts": "export const x = 1;\n" },
    });
    expect(tools.readFile("src/foo.ts")).toContain("export const x");
    expect(journal.snapshotEvents()).toContainEqual({
      type: "tool",
      name: "read_file",
      detail: "src/foo.ts",
    });
  });

  it("rejects traversal and absolute paths before reading", () => {
    const { repo, tools } = makeHarness({ files: { "src/foo.ts": "x" } });
    expect(() => tools.readFile("../.env")).toThrow("unsafe repository path");
    expect(() => tools.readFile("/etc/passwd")).toThrow("unsafe repository path");
    expect(repo.readPaths).toEqual([]);
  });

  it("wraps backend read errors in ToolExecutionError", () => {
    const { tools } = makeHarness({
      files: { "src/foo.ts": "x" },
      failReadPaths: ["src/foo.ts"],
    });
    expect(() => tools.readFile("src/foo.ts")).toThrow(ToolExecutionError);
  });

  it("caps changed files and records one truncation warning", () => {
    const files = Array.from({ length: 5 }, (_, index) =>
      makeChangedFile({ path: `src/file-${index}.ts` })
    );
    const { journal, tools } = makeHarness({
      changedFiles: files,
      maxChangedFiles: 2,
    });
    expect(tools.listChangedFiles()).toHaveLength(2);
    expect(tools.listChangedFiles()).toHaveLength(2);
    expect(
      journal.snapshotWarnings().filter((warning) =>
        warning.startsWith("changed_files_truncated")
      )
    ).toEqual(["changed_files_truncated:5->2"]);
  });

  it("denies unknown tools and logs tool_denied", () => {
    const { journal, tools } = makeHarness({ files: {} });
    expect(() => tools.invoke("run_shell", { cmd: "rm -rf /" })).toThrow(
      ToolAccessError
    );
    expect(journal.snapshotEvents()).toContainEqual({
      type: "error",
      name: "tool_denied",
      detail: "run_shell",
    });
  });

  it("only exposes an explicit read-only allowlist", () => {
    expect([...ALLOWED_TOOL_NAMES]).toEqual([
      "get_pr",
      "list_changed_files",
      "read_file",
      "search_symbol",
      "find_doc_mentions",
      "check_path",
      "read_ci_summary",
    ]);
    const { tools } = makeHarness({ files: {} });
    expect(() => tools.invoke("write_file", { path: "x" })).toThrow(
      ToolAccessError
    );
  });

  it("invokes read_file through validated dispatch", () => {
    const { tools } = makeHarness({
      files: { "src/foo.ts": "export const x = 1;\n" },
    });
    expect(tools.invoke("read_file", { path: "src/foo.ts" })).toContain(
      "export const x"
    );
    expect(() => tools.invoke("read_file", {})).toThrow(ToolExecutionError);
  });

  it("searches symbols only in added lines using AST", () => {
    const { tools } = makeHarness({
      files: {
        "src/api.ts": "export function getUser() {}\nexport function other() {}\n",
      },
      changedFiles: [
        makeAddedFile("src/api.ts", [
          "export function getUser() {}",
          "export function other() {}",
        ]),
      ],
    });
    const matches = tools.searchSymbol("getUser");
    expect(matches).toEqual([
      {
        path: "src/api.ts",
        line: 1,
        content: "export function getUser() {}",
        commitSha: "2222222222222222222222222222222222222222",
        via: "ast",
      },
    ]);
    expect(tools.searchSymbol("missing")).toEqual([]);
  });

  it("prefers an AST declaration over a comment-only mention", () => {
    const { tools } = makeHarness({
      files: { "src/api.ts": "// getUser\nexport function getUser() {}\n" },
      changedFiles: [
        makeAddedFile("src/api.ts", [
          "// getUser",
          "export function getUser() {}",
        ]),
      ],
    });
    expect(tools.searchSymbol("getUser")).toEqual([
      {
        path: "src/api.ts",
        line: 2,
        content: "export function getUser() {}",
        commitSha: "2222222222222222222222222222222222222222",
        via: "ast",
      },
    ]);
  });

  it("falls back to text search for non-TS files", () => {
    const { tools } = makeHarness({
      changedFiles: [makeAddedFile("config.yml", ["getUser: true"])],
    });
    expect(tools.searchSymbol("getUser")).toEqual([
      {
        path: "config.yml",
        line: 1,
        content: "getUser: true",
        commitSha: "2222222222222222222222222222222222222222",
        via: "text",
      },
    ]);
  });

  it("limits search symbol results and records truncation", () => {
    const { journal, tools } = makeHarness({
      changedFiles: [
        makeAddedFile("src/api.ts", ["getUser", "getUser", "getUser"]),
      ],
      maxSearchResults: 2,
    });
    expect(tools.searchSymbol("getUser")).toHaveLength(2);
    expect(
      journal
        .snapshotEvents()
        .some((event) => event.detail?.includes("truncated"))
    ).toBe(true);
  });

  it("searches doc mentions only in doc files", () => {
    const { tools } = makeHarness({
      changedFiles: [
        makeAddedFile("README.md", ["getUser docs"]),
        makeAddedFile("src/foo.ts", ["getUser source"]),
      ],
    });
    const matches = tools.findDocMentions("getUser");
    expect(matches.map((match) => match.path)).toEqual(["README.md"]);
  });

  it("checks paths and classifies test/doc/source kinds", () => {
    const { tools } = makeHarness({
      files: { "tests/a.test.ts": "test()", "README.md": "docs" },
    });
    expect(tools.checkPath("tests/a.test.ts")).toEqual({
      path: "tests/a.test.ts",
      exists: true,
      isTest: true,
      isDoc: false,
      isSource: false,
    });
    expect(tools.checkPath("README.md").isDoc).toBe(true);
    expect(tools.checkPath("missing.ts").exists).toBe(false);
  });

  it("reads CI summary without executing commands", () => {
    const repo = new FakeRepository({ ciSummary: "green" });
    const journal = new RunJournal();
    const tools = new ReadOnlyTools(repo, journal);
    expect(tools.readCiSummary()).toBe("green");
    expect(journal.snapshotEvents()).toContainEqual({
      type: "tool",
      name: "read_ci_summary",
    });
  });
});
