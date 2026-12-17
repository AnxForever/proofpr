import { describe, expect, it } from "vitest";
import {
  countAddedLines,
  isDocPath,
  isSourcePath,
  isTestPath,
  parseUnifiedDiff,
} from "../src/diff.js";

const MODIFIED_DIFF = `diff --git a/src/foo.ts b/src/foo.ts
index 1111111..2222222 100644
--- a/src/foo.ts
+++ b/src/foo.ts
@@ -1,2 +1,3 @@
 const a = 1;
+export function foo() {}
 const b = 2;
`;

const NEW_FILE_DIFF = `diff --git a/tests/foo.test.ts b/tests/foo.test.ts
new file mode 100644
index 0000000..1111111
--- /dev/null
+++ b/tests/foo.test.ts
@@ -0,0 +1,2 @@
+import { test } from "vitest";
+test("foo", () => {});
`;

const DELETED_DIFF = `diff --git a/src/old.ts b/src/old.ts
deleted file mode 100644
index 1111111..0000000
--- a/src/old.ts
+++ /dev/null
@@ -1,2 +0,0 @@
-const x = 1;
-const y = 2;
`;

describe("parseUnifiedDiff", () => {
  it("returns [] for empty diff", () => {
    expect(parseUnifiedDiff("")).toEqual([]);
    expect(parseUnifiedDiff("   \n")).toEqual([]);
  });

  it("parses modified file added lines with new line numbers", () => {
    const files = parseUnifiedDiff(MODIFIED_DIFF);
    expect(files).toHaveLength(1);
    expect(files[0]?.path).toBe("src/foo.ts");
    expect(files[0]?.status).toBe("modified");
    expect(files[0]?.addedLines).toEqual([
      { line: 2, content: "export function foo() {}" },
    ]);
    expect(files[0]?.removedLines).toEqual([]);
  });

  it("parses new files and sets status added", () => {
    const files = parseUnifiedDiff(NEW_FILE_DIFF);
    expect(files[0]?.path).toBe("tests/foo.test.ts");
    expect(files[0]?.status).toBe("added");
    expect(files[0]?.addedLines.map((line) => line.line)).toEqual([1, 2]);
  });

  it("parses deleted files and removed line numbers", () => {
    const files = parseUnifiedDiff(DELETED_DIFF);
    expect(files[0]?.path).toBe("src/old.ts");
    expect(files[0]?.status).toBe("deleted");
    expect(files[0]?.removedLines).toEqual([
      { line: 1, content: "const x = 1;" },
      { line: 2, content: "const y = 2;" },
    ]);
  });

  it("parses a zero-length old hunk range", () => {
    const files = parseUnifiedDiff(
      `diff --git a/a.ts b/a.ts
new file mode 100644
--- /dev/null
+++ b/a.ts
@@ -0,0 +1,2 @@
+line one
+line two
`
    );
    expect(files[0]?.addedLines).toEqual([
      { line: 1, content: "line one" },
      { line: 2, content: "line two" },
    ]);
  });

  it("parses renamed files with oldPath", () => {
    const files = parseUnifiedDiff(`diff --git a/old.ts b/new.ts
similarity index 100%
rename from old.ts
rename to new.ts
`);
    expect(files).toHaveLength(1);
    expect(files[0]?.status).toBe("renamed");
    expect(files[0]?.oldPath).toBe("old.ts");
    expect(files[0]?.path).toBe("new.ts");
    expect(files[0]?.addedLines).toEqual([]);
  });

  it("marks binary files", () => {
    const files = parseUnifiedDiff(`diff --git a/logo.png b/logo.png
index 1111111..2222222 100644
Binary files a/logo.png and b/logo.png differ
`);
    expect(files[0]?.binary).toBe(true);
    expect(files[0]?.path).toBe("logo.png");
  });

  it("parses multiple files", () => {
    const files = parseUnifiedDiff(`${NEW_FILE_DIFF}${MODIFIED_DIFF}`);
    expect(files.map((file) => file.path)).toEqual([
      "tests/foo.test.ts",
      "src/foo.ts",
    ]);
  });

  it("ignores no-newline metadata lines", () => {
    const files = parseUnifiedDiff(`diff --git a/a.txt b/a.txt
--- a/a.txt
+++ b/a.txt
@@ -1 +1 @@
-old
+new
\\ No newline at end of file
`);
    expect(files[0]?.addedLines).toEqual([{ line: 1, content: "new" }]);
  });

  it("handles CRLF diff text", () => {
    const files = parseUnifiedDiff(MODIFIED_DIFF.replace(/\n/g, "\r\n"));
    expect(files[0]?.addedLines[0]?.content).toBe("export function foo() {}");
  });

  it("counts added lines across files", () => {
    const files = parseUnifiedDiff(`${NEW_FILE_DIFF}${MODIFIED_DIFF}`);
    expect(countAddedLines(files)).toBe(3);
  });
});

describe("path classifiers", () => {
  it.each([
    "src/foo.test.ts",
    "src/foo.spec.tsx",
    "tests/unit/a.ts",
    "packages/x/__tests__/a.ts",
    "test_parser.py",
    "parser_test.go",
  ])("recognizes test path %s", (path) => {
    expect(isTestPath(path)).toBe(true);
  });

  it.each(["src/foo.ts", "src/contest.ts", "src/testing.ts"])(
    "does not treat %s as a test path",
    (path) => {
      expect(isTestPath(path)).toBe(false);
    }
  );

  it.each(["README.md", "docs/guide.md", "docs/raw.ts", "CHANGELOG"])(
    "recognizes doc path %s",
    (path) => {
      expect(isDocPath(path)).toBe(true);
    }
  );

  it.each(["src/foo.ts", "package.json", "src/docs-page.tsx"])(
    "does not treat %s as a doc path",
    (path) => {
      expect(isDocPath(path)).toBe(false);
    }
  );

  it("identifies source paths and excludes tests/docs", () => {
    expect(isSourcePath("src/foo.ts")).toBe(true);
    expect(isSourcePath("src/foo.test.ts")).toBe(false);
    expect(isSourcePath("README.md")).toBe(false);
    expect(isSourcePath("logo.png")).toBe(false);
  });
});
