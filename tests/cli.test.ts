import { describe, expect, it } from "vitest";
import {
  CliError,
  HELP_TEXT,
  main,
  parseCliArgs,
} from "../src/cli.js";

describe("parseCliArgs", () => {
  it("returns help for no arguments", () => {
    expect(parseCliArgs([])).toEqual({ kind: "help" });
  });

  it("returns help for --help", () => {
    expect(parseCliArgs(["--help"])).toEqual({ kind: "help" });
    expect(parseCliArgs(["review", "-h"])).toEqual({ kind: "help" });
  });

  it("parses required review flags with defaults", () => {
    const parsed = parseCliArgs([
      "review",
      "--repo",
      "D:/repo",
      "--base",
      "HEAD~1",
      "--head",
      "HEAD",
    ]);
    expect(parsed).toEqual({
      kind: "review",
      options: {
        repoPath: "D:/repo",
        baseRef: "HEAD~1",
        headRef: "HEAD",
        format: "markdown",
      },
    });
  });

  it("allows flags without the review command", () => {
    const parsed = parseCliArgs([
      "--repo",
      "D:/repo",
      "--base",
      "a",
      "--head",
      "b",
      "--format",
      "json",
    ]);
    expect(parsed.kind).toBe("review");
    if (parsed.kind === "review") {
      expect(parsed.options.format).toBe("json");
    }
  });

  it("parses the --with-model boolean flag", () => {
    const parsed = parseCliArgs([
      "review",
      "--repo",
      "D:/repo",
      "--base",
      "base",
      "--head",
      "head",
      "--with-model",
    ]);
    expect(parsed).toMatchObject({
      kind: "review",
      options: { withModel: true },
    });
  });

  it("documents the model flag in help", () => {
    expect(HELP_TEXT).toContain("--with-model");
    expect(HELP_TEXT).toContain("PROOFPR_LLM_*");
    expect(HELP_TEXT).toContain("DEEPSEEK_API_KEY");
  });

  it("parses all optional flags", () => {
    const parsed = parseCliArgs([
      "review",
      "--repo",
      "D:/repo",
      "--base",
      "base",
      "--head",
      "head",
      "--title",
      "Title",
      "--body-file",
      "body.txt",
      "--pr-url",
      "https://example.com/pr/1",
      "--out",
      "report.md",
      "--max-claims",
      "5",
    ]);
    expect(parsed).toMatchObject({
      kind: "review",
      options: {
        title: "Title",
        bodyFile: "body.txt",
        prUrl: "https://example.com/pr/1",
        out: "report.md",
        maxClaims: 5,
      },
    });
  });

  it("rejects unknown commands", () => {
    expect(() => parseCliArgs(["publish"])).toThrow(CliError);
  });

  it("rejects unknown options", () => {
    expect(() =>
      parseCliArgs([
        "review",
        "--repo",
        "r",
        "--base",
        "a",
        "--head",
        "b",
        "--nope",
        "x",
      ])
    ).toThrow("unknown option: --nope");
  });

  it("rejects prototype-named arguments", () => {
    for (const option of ["toString", "constructor", "__proto__"]) {
      expect(() =>
        parseCliArgs([
          "review",
          "--repo",
          "r",
          "--base",
          "a",
          "--head",
          "b",
          option,
        ])
      ).toThrow(`unknown option: ${option}`);
    }
  });

  it("rejects missing flag values", () => {
    expect(() => parseCliArgs(["review", "--repo"])).toThrow(
      "missing value for --repo"
    );
  });

  it("requires repo, base, and head", () => {
    expect(() => parseCliArgs(["review", "--base", "a", "--head", "b"])).toThrow(
      "--repo is required"
    );
    expect(() => parseCliArgs(["review", "--repo", "r", "--head", "b"])).toThrow(
      "--base is required"
    );
    expect(() => parseCliArgs(["review", "--repo", "r", "--base", "a"])).toThrow(
      "--head is required"
    );
  });

  it("rejects conflicting body flags", () => {
    expect(() =>
      parseCliArgs([
        "review",
        "--repo",
        "r",
        "--base",
        "a",
        "--head",
        "b",
        "--body",
        "inline",
        "--body-file",
        "body.txt",
      ])
    ).toThrow("--body and --body-file cannot be used together");
  });

  it("rejects unsupported formats", () => {
    expect(() =>
      parseCliArgs([
        "review",
        "--repo",
        "r",
        "--base",
        "a",
        "--head",
        "b",
        "--format",
        "html",
      ])
    ).toThrow("--format must be markdown or json");
  });

  it("rejects invalid max-claims values", () => {
    for (const value of ["0", "101", "abc", "1.5"]) {
      expect(() =>
        parseCliArgs([
          "review",
          "--repo",
          "r",
          "--base",
          "a",
          "--head",
          "b",
          "--max-claims",
          value,
        ])
      ).toThrow("--max-claims must be an integer in 1..100");
    }
  });
});

describe("main", () => {
  it("prints help and returns 0 for --help", async () => {
    let out = "";
    const code = await main(["--help"], {
      stdout: (text) => {
        out += text;
      },
      stderr: () => {},
    });
    expect(code).toBe(0);
    expect(out).toContain("ProofPR — read-only PR claim evidence checker");
    expect(out).toBe(HELP_TEXT);
  });

  it("returns 1 and prints errors for invalid arguments", async () => {
    let err = "";
    const code = await main(["review"], {
      stdout: () => {},
      stderr: (text) => {
        err += text;
      },
    });
    expect(code).toBe(1);
    expect(err).toContain("ProofPR error: --repo is required");
  });

  it("refuses --with-model when no provider key is configured", async () => {
    let err = "";
    const code = await main(
      [
        "review",
        "--repo",
        "missing-repo",
        "--base",
        "a",
        "--head",
        "b",
        "--with-model",
      ],
      {
        stdout: () => {},
        stderr: (text) => {
          err += text;
        },
        env: {},
      }
    );
    expect(code).toBe(1);
    expect(err).toContain(
      "--with-model requires PROOFPR_LLM_API_KEY or DEEPSEEK_API_KEY"
    );
  });
});
