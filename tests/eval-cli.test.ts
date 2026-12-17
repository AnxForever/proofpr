import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import {
  EVAL_HELP_TEXT,
  EvalCliError,
  mainEval,
  parseEvalCliArgs,
} from "../src/eval-cli.js";

const FIXTURE_PATH = resolve("eval/fixtures/synthetic.jsonl");

describe("parseEvalCliArgs", () => {
  it("returns help for no arguments or --help", () => {
    expect(parseEvalCliArgs([])).toEqual({ kind: "help" });
    expect(parseEvalCliArgs(["--help"])).toEqual({ kind: "help" });
  });

  it("accepts a leading pnpm argument separator", () => {
    expect(parseEvalCliArgs(["--", "--cases", FIXTURE_PATH])).toEqual({
      kind: "run",
      options: {
        casesPath: FIXTURE_PATH,
        withModel: false,
        format: "text",
      },
    });
  });

  it("parses defaults and optional flags", () => {
    expect(parseEvalCliArgs(["--cases", FIXTURE_PATH])).toEqual({
      kind: "run",
      options: {
        casesPath: FIXTURE_PATH,
        withModel: false,
        format: "text",
      },
    });
    expect(
      parseEvalCliArgs([
        "--cases",
        FIXTURE_PATH,
        "--with-model",
        "--format",
        "json",
        "--max-claims",
        "5",
      ])
    ).toEqual({
      kind: "run",
      options: {
        casesPath: FIXTURE_PATH,
        withModel: true,
        format: "json",
        maxClaims: 5,
      },
    });
  });

  it("rejects unknown options and missing values", () => {
    expect(() => parseEvalCliArgs(["--nope"])).toThrow(EvalCliError);
    expect(() => parseEvalCliArgs(["--cases"])).toThrow(
      "missing value for --cases"
    );
  });

  it("rejects prototype-named arguments", () => {
    for (const option of ["toString", "constructor", "__proto__"]) {
      expect(() => parseEvalCliArgs([option])).toThrow(
        `unknown option: ${option}`
      );
    }
  });

  it("validates format and max-claims", () => {
    expect(() =>
      parseEvalCliArgs(["--cases", FIXTURE_PATH, "--format", "html"])
    ).toThrow("--format must be text or json");
    for (const value of ["0", "101", "abc", "1.5"]) {
      expect(() =>
        parseEvalCliArgs(["--cases", FIXTURE_PATH, "--max-claims", value])
      ).toThrow("--max-claims must be an integer in 1..100");
    }
  });
});

describe("mainEval", () => {
  it("is wired as the proofpr-eval package binary", () => {
    const packageJson: unknown = JSON.parse(
      readFileSync(resolve("package.json"), "utf8")
    );
    expect(packageJson).toMatchObject({
      bin: { "proofpr-eval": "./dist/eval-cli.js" },
    });
  });

  it("prints help and returns 0", async () => {
    let out = "";
    const code = await mainEval(["--help"], {
      stdout: (text) => {
        out += text;
      },
      stderr: () => {},
    });
    expect(code).toBe(0);
    expect(out).toBe(EVAL_HELP_TEXT);
  });

  it("runs the synthetic fixture offline and prints JSON", async () => {
    let out = "";
    let err = "";
    const code = await mainEval(
      ["--cases", FIXTURE_PATH, "--format", "json"],
      {
        stdout: (text) => {
          out += text;
        },
        stderr: (text) => {
          err += text;
        },
        env: {},
      }
    );
    expect(code).toBe(0);
    expect(err).toBe("");
    const parsed = JSON.parse(out) as {
      metrics: { totalCases: number; statusAccuracy: number; citationValidRate: number };
      cases: Array<{ id: string; source: string }>;
    };
    expect(parsed.metrics.totalCases).toBe(8);
    expect(parsed.metrics.statusAccuracy).toBe(1);
    expect(parsed.metrics.citationValidRate).toBe(1);
    expect(parsed.cases.every((entry) => entry.source === "synthetic")).toBe(true);
  });

  it("prints the text summary by default", async () => {
    let out = "";
    const code = await mainEval(["--cases", FIXTURE_PATH], {
      stdout: (text) => {
        out += text;
      },
      stderr: () => {},
      env: {},
    });
    expect(code).toBe(0);
    expect(out).toContain("eval: cases=8");
    expect(out).toContain("syn-adds-tests-with-test [synthetic] MATCH");
  });

  it("fails clearly when --with-model has no provider key", async () => {
    let err = "";
    const code = await mainEval(
      ["--cases", FIXTURE_PATH, "--with-model"],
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

  it("returns 1 for a missing cases file", async () => {
    let err = "";
    const code = await mainEval(
      ["--cases", "eval/fixtures/does-not-exist.jsonl"],
      {
        stdout: () => {},
        stderr: (text) => {
          err += text;
        },
        env: {},
      }
    );
    expect(code).toBe(1);
    expect(err).toContain("ProofPR eval error:");
  });
});
