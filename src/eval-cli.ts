#!/usr/bin/env node
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import {
  formatEvalSummary,
  loadEvalCasesFile,
  runEvalCases,
} from "./eval.js";
import { createOpenAiCompatibleVerifierFromEnv } from "./llm-verifier.js";
import type { SemanticVerifier } from "./verifier.js";

export const EVAL_HELP_TEXT = `ProofPR evaluation harness (P2)

Usage:
  pnpm eval -- --cases <path> [options]
  proofpr-eval --cases <path> [options]

Options:
  --cases <path>      JSONL eval cases file (default: eval/fixtures/synthetic.jsonl)
  --with-model        Use OpenAI-compatible verifier from PROOFPR_LLM_* / DEEPSEEK_API_KEY
  --format <format>   text (default) or json
  --max-claims <n>    Maximum claims to extract per case (default: 12)
  -h, --help          Show this help

Boundary:
  Synthetic fixtures are not benchmark results. Real hold-out metrics require
  the P0 AIDev/PR-MCI labeling and licensing work to be completed first.
`;

export interface EvalCliOptions {
  casesPath: string;
  withModel: boolean;
  format: "text" | "json";
  maxClaims?: number;
}

export type ParsedEvalCli =
  | { kind: "help" }
  | { kind: "run"; options: EvalCliOptions };

export class EvalCliError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "EvalCliError";
  }
}

const EVAL_FLAGS_WITH_VALUE: Record<string, true> = {
  "--cases": true,
  "--format": true,
  "--max-claims": true,
};

const EVAL_FLAGS_WITHOUT_VALUE: Record<string, true> = {
  "--with-model": true,
};

const DEFAULT_CASES_PATH = "eval/fixtures/synthetic.jsonl";

export function parseEvalCliArgs(argv: string[]): ParsedEvalCli {
  if (argv.length === 0 || argv.includes("--help") || argv.includes("-h")) {
    return { kind: "help" };
  }
  const values = new Map<string, string>();
  const args = [...argv];
  if (args[0] === "--") {
    args.shift();
  }
  for (let index = 0; index < args.length; index += 1) {
    const arg = args[index]!;
    if (Object.hasOwn(EVAL_FLAGS_WITHOUT_VALUE, arg)) {
      values.set(arg, "true");
      continue;
    }
    if (!Object.hasOwn(EVAL_FLAGS_WITH_VALUE, arg)) {
      throw new EvalCliError(`unknown option: ${arg}`);
    }
    const value = args[index + 1];
    if (value === undefined) {
      throw new EvalCliError(`missing value for ${arg}`);
    }
    values.set(arg, value);
    index += 1;
  }

  const format = values.get("--format") ?? "text";
  if (format !== "text" && format !== "json") {
    throw new EvalCliError("--format must be text or json");
  }
  let maxClaims: number | undefined;
  if (values.has("--max-claims")) {
    const raw = values.get("--max-claims") ?? "";
    if (!/^\d+$/.test(raw)) {
      throw new EvalCliError("--max-claims must be an integer in 1..100");
    }
    const parsed = Number.parseInt(raw, 10);
    if (!Number.isInteger(parsed) || parsed < 1 || parsed > 100) {
      throw new EvalCliError("--max-claims must be an integer in 1..100");
    }
    maxClaims = parsed;
  }

  const options: EvalCliOptions = {
    casesPath: values.get("--cases") ?? DEFAULT_CASES_PATH,
    withModel: values.get("--with-model") === "true",
    format,
  };
  if (maxClaims !== undefined) {
    options.maxClaims = maxClaims;
  }
  return { kind: "run", options };
}

export interface EvalMainDependencies {
  stdout?: (text: string) => void;
  stderr?: (text: string) => void;
  env?: NodeJS.ProcessEnv;
}

export async function mainEval(
  argv: string[] = process.argv.slice(2),
  dependencies: EvalMainDependencies = {}
): Promise<number> {
  const stdout = dependencies.stdout ?? ((text: string) => process.stdout.write(text));
  const stderr = dependencies.stderr ?? ((text: string) => process.stderr.write(text));
  try {
    const parsed = parseEvalCliArgs(argv);
    if (parsed.kind === "help") {
      stdout(EVAL_HELP_TEXT);
      return 0;
    }
    const options = parsed.options;
    let verifier: SemanticVerifier | undefined;
    if (options.withModel) {
      const configured = createOpenAiCompatibleVerifierFromEnv(
        dependencies.env ?? process.env
      );
      if (!configured) {
        throw new EvalCliError(
          "--with-model requires PROOFPR_LLM_API_KEY or DEEPSEEK_API_KEY"
        );
      }
      verifier = configured;
    }
    const cases = loadEvalCasesFile(resolve(options.casesPath));
    const result = await runEvalCases(cases, {
      ...(verifier ? { verifier } : {}),
      ...(options.maxClaims !== undefined
        ? { maxClaims: options.maxClaims }
        : {}),
    });
    if (options.format === "json") {
      stdout(`${JSON.stringify(result, null, 2)}\n`);
    } else {
      stdout(`${formatEvalSummary(result)}\n`);
    }
    return 0;
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    stderr(`ProofPR eval error: ${message}\n`);
    return 1;
  }
}

const isEntrypoint =
  process.argv[1] !== undefined &&
  resolve(process.argv[1]) === fileURLToPath(import.meta.url);

if (isEntrypoint) {
  mainEval().then((code) => {
    process.exitCode = code;
  });
}
