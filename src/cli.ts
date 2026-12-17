#!/usr/bin/env node
import { readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { BudgetTracker } from "./budget.js";
import { LocalGitBackend } from "./git.js";
import { runReview } from "./graph.js";
import { RunJournal } from "./journal.js";
import { renderReport } from "./report.js";
import { ReadOnlyTools } from "./tools.js";

export const HELP_TEXT = `ProofPR — read-only PR claim evidence checker (P1)

Usage:
  proofpr review --repo <path> --base <ref> --head <ref> [options]

Options:
  --repo <path>          Local git repository path
  --base <ref>           Base commit/ref
  --head <ref>           Head commit/ref
  --title <text>         PR title (default: head commit subject)
  --body <text>          PR body (default: head commit body)
  --body-file <path>     Read PR body from a UTF-8 file
  --pr-url <url>         Optional PR URL recorded in the report
  --format <format>      markdown (default) or json
  --out <path>           Write report to a file instead of stdout
  --max-claims <n>       Maximum claims to extract (default: 12)
  -h, --help             Show this help

Boundary:
  P1 is deterministic and offline. It does not call a model, run repository
  code, modify files, or post PR comments. Semantic claims are reported as
  insufficient_evidence with their reason.
`;

export interface ReviewCliOptions {
  repoPath: string;
  baseRef: string;
  headRef: string;
  title?: string;
  body?: string;
  bodyFile?: string;
  prUrl?: string;
  format: "markdown" | "json";
  out?: string;
  maxClaims?: number;
}

export type ParsedCli =
  | { kind: "help" }
  | { kind: "review"; options: ReviewCliOptions };

export class CliError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "CliError";
  }
}

const FLAGS_WITH_VALUE: Record<string, true> = {
  "--repo": true,
  "--base": true,
  "--head": true,
  "--title": true,
  "--body": true,
  "--body-file": true,
  "--pr-url": true,
  "--format": true,
  "--out": true,
  "--max-claims": true,
};

export function parseCliArgs(argv: string[]): ParsedCli {
  if (argv.length === 0 || argv.includes("--help") || argv.includes("-h")) {
    return { kind: "help" };
  }
  const args = [...argv];
  if (args[0] === "review") {
    args.shift();
  } else if (args[0]?.startsWith("-")) {
    // Allow flags without the `review` command for short demos.
  } else {
    throw new CliError(`unknown command: ${args[0]}`);
  }

  const values = new Map<string, string>();
  for (let index = 0; index < args.length; index += 1) {
    const flag = args[index]!;
    if (!FLAGS_WITH_VALUE[flag]) {
      throw new CliError(`unknown option: ${flag}`);
    }
    const value = args[index + 1];
    if (value === undefined) {
      throw new CliError(`missing value for ${flag}`);
    }
    values.set(flag, value);
    index += 1;
  }

  const repoPath = values.get("--repo");
  const baseRef = values.get("--base");
  const headRef = values.get("--head");
  if (!repoPath) {
    throw new CliError("--repo is required");
  }
  if (!baseRef) {
    throw new CliError("--base is required");
  }
  if (!headRef) {
    throw new CliError("--head is required");
  }
  if (values.has("--body") && values.has("--body-file")) {
    throw new CliError("--body and --body-file cannot be used together");
  }
  const format = values.get("--format") ?? "markdown";
  if (format !== "markdown" && format !== "json") {
    throw new CliError("--format must be markdown or json");
  }
  let maxClaims: number | undefined;
  if (values.has("--max-claims")) {
    const raw = values.get("--max-claims") ?? "";
    if (!/^\d+$/.test(raw)) {
      throw new CliError("--max-claims must be an integer in 1..100");
    }
    const parsed = Number.parseInt(raw, 10);
    if (!Number.isInteger(parsed) || parsed < 1 || parsed > 100) {
      throw new CliError("--max-claims must be an integer in 1..100");
    }
    maxClaims = parsed;
  }

  const options: ReviewCliOptions = {
    repoPath,
    baseRef,
    headRef,
    format,
  };
  if (values.has("--title")) options.title = values.get("--title");
  if (values.has("--body")) options.body = values.get("--body");
  if (values.has("--body-file")) options.bodyFile = values.get("--body-file");
  if (values.has("--pr-url")) options.prUrl = values.get("--pr-url");
  if (values.has("--out")) options.out = values.get("--out");
  if (maxClaims !== undefined) options.maxClaims = maxClaims;

  return { kind: "review", options };
}

export interface MainDependencies {
  stdout?: (text: string) => void;
  stderr?: (text: string) => void;
}

export async function main(
  argv: string[] = process.argv.slice(2),
  dependencies: MainDependencies = {}
): Promise<number> {
  const stdout = dependencies.stdout ?? ((text: string) => process.stdout.write(text));
  const stderr = dependencies.stderr ?? ((text: string) => process.stderr.write(text));

  try {
    const parsed = parseCliArgs(argv);
    if (parsed.kind === "help") {
      stdout(HELP_TEXT);
      return 0;
    }
    const options = parsed.options;
    const body = options.bodyFile
      ? readFileSync(resolve(options.bodyFile), "utf8")
      : options.body;
    const backend = new LocalGitBackend({
      repoPath: options.repoPath,
      baseRef: options.baseRef,
      headRef: options.headRef,
      ...(options.title !== undefined ? { title: options.title } : {}),
      ...(body !== undefined ? { body } : {}),
      ...(options.prUrl !== undefined ? { prUrl: options.prUrl } : {}),
    });
    const journal = new RunJournal();
    const tools = new ReadOnlyTools(backend, journal);
    const report = await runReview({
      tools,
      budget: new BudgetTracker(),
      ...(options.maxClaims !== undefined ? { maxClaims: options.maxClaims } : {}),
    });
    const rendered = renderReport(report, options.format);
    if (options.out) {
      writeFileSync(resolve(options.out), rendered, "utf8");
    } else {
      stdout(rendered);
    }
    return 0;
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    stderr(`ProofPR error: ${message}\n`);
    return 1;
  }
}

const isEntrypoint =
  process.argv[1] !== undefined &&
  resolve(process.argv[1]) === fileURLToPath(import.meta.url);

if (isEntrypoint) {
  main().then((code) => {
    process.exitCode = code;
  });
}
