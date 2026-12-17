#!/usr/bin/env node
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { z } from "zod";
import {
  extractClaimsFromText,
  reviewClaim,
  reviewPullRequest,
} from "./sdk.js";
import { PROOFP_R_VERSION } from "./version.js";

export interface ProofPrMcpServerOptions {
  env?: NodeJS.ProcessEnv;
}

const READ_ONLY_ANNOTATIONS = {
  readOnlyHint: true,
  destructiveHint: false,
  idempotentHint: true,
  openWorldHint: false,
} as const;

function errorText(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function jsonText(value: unknown): { content: Array<{ type: "text"; text: string }> } {
  return { content: [{ type: "text", text: JSON.stringify(value, null, 2) }] };
}

export function createProofPrMcpServer(
  options: ProofPrMcpServerOptions = {}
): McpServer {
  const env = options.env ?? process.env;
  const server = new McpServer({
    name: "proofpr",
    version: PROOFP_R_VERSION,
  });

  server.registerTool(
    "review_pr_claims",
    {
      title: "Review PR claims against code evidence",
      description:
        "Read-only review of a local git diff and PR title/body. Extracts claims, checks them against added code/docs/tests, and returns a ProofPR ReviewReport JSON containing supported / contradicted / insufficient_evidence claims with path:line evidence. Never modifies files or posts comments.",
      inputSchema: {
        repoPath: z.string().min(1).describe("Path to a local git repository."),
        baseRef: z.string().min(1).describe("Base commit or ref of the PR."),
        headRef: z.string().min(1).describe("Head commit or ref of the PR."),
        title: z.string().optional().describe("PR title; defaults to the head commit subject."),
        body: z.string().optional().describe("PR body; defaults to the head commit body."),
        prUrl: z.string().optional().describe("Optional PR URL recorded in the report."),
        maxClaims: z
          .number()
          .int()
          .min(1)
          .max(100)
          .optional()
          .describe("Maximum claims to extract (default 12)."),
        withModel: z
          .boolean()
          .optional()
          .describe("Enable the optional OpenAI-compatible semantic verifier using server env vars."),
      },
      annotations: {
        ...READ_ONLY_ANNOTATIONS,
        openWorldHint: true,
      },
    },
    async (args) => {
      try {
        const report = await reviewPullRequest({
          repoPath: args.repoPath,
          baseRef: args.baseRef,
          headRef: args.headRef,
          ...(args.title !== undefined ? { title: args.title } : {}),
          ...(args.body !== undefined ? { body: args.body } : {}),
          ...(args.prUrl !== undefined ? { prUrl: args.prUrl } : {}),
          ...(args.maxClaims !== undefined ? { maxClaims: args.maxClaims } : {}),
          ...(args.withModel !== undefined ? { withModel: args.withModel } : {}),
          env,
        });
        return jsonText(report);
      } catch (error) {
        return {
          isError: true,
          content: [
            {
              type: "text",
              text: `ProofPR error: ${errorText(error)}`,
            },
          ],
        };
      }
    }
  );

  server.registerTool(
    "verify_claim",
    {
      title: "Verify one explicit claim against code evidence",
      description:
        "Read-only verification of a single claim quote against a local git diff. Returns a ReviewReport JSON containing one claim with path:line evidence or an insufficient_evidence reason.",
      inputSchema: {
        repoPath: z.string().min(1),
        baseRef: z.string().min(1),
        headRef: z.string().min(1),
        quote: z.string().min(1).describe("Claim sentence to verify."),
        title: z.string().optional(),
        body: z.string().optional(),
        prUrl: z.string().optional(),
        withModel: z.boolean().optional(),
      },
      annotations: {
        ...READ_ONLY_ANNOTATIONS,
        openWorldHint: true,
      },
    },
    async (args) => {
      try {
        const report = await reviewClaim({
          repoPath: args.repoPath,
          baseRef: args.baseRef,
          headRef: args.headRef,
          quote: args.quote,
          ...(args.title !== undefined ? { title: args.title } : {}),
          ...(args.body !== undefined ? { body: args.body } : {}),
          ...(args.prUrl !== undefined ? { prUrl: args.prUrl } : {}),
          ...(args.withModel !== undefined ? { withModel: args.withModel } : {}),
          env,
        });
        return jsonText(report);
      } catch (error) {
        return {
          isError: true,
          content: [
            {
              type: "text",
              text: `ProofPR error: ${errorText(error)}`,
            },
          ],
        };
      }
    }
  );

  server.registerTool(
    "extract_claims",
    {
      title: "Extract claim drafts from PR text",
      description:
        "Read-only heuristic extraction of verifiable claims from PR title/body text. Prefer review_pr_claims for final evidence-backed verdicts; this tool only returns ClaimDraft JSON.",
      inputSchema: {
        title: z.string().optional(),
        body: z.string().optional(),
        maxClaims: z.number().int().min(1).max(100).optional(),
      },
      annotations: READ_ONLY_ANNOTATIONS,
    },
    async (args) => {
      try {
        return jsonText({
          claims: extractClaimsFromText({
            ...(args.title !== undefined ? { title: args.title } : {}),
            ...(args.body !== undefined ? { body: args.body } : {}),
            ...(args.maxClaims !== undefined ? { maxClaims: args.maxClaims } : {}),
          }),
        });
      } catch (error) {
        return {
          isError: true,
          content: [
            {
              type: "text",
              text: `ProofPR error: ${errorText(error)}`,
            },
          ],
        };
      }
    }
  );

  return server;
}

export async function startMcpServer(
  options: ProofPrMcpServerOptions = {}
): Promise<void> {
  const server = createProofPrMcpServer(options);
  const transport = new StdioServerTransport();
  await server.connect(transport);
}

const isEntrypoint =
  process.argv[1] !== undefined &&
  resolve(process.argv[1]) === fileURLToPath(import.meta.url);

if (isEntrypoint) {
  startMcpServer().catch((error: unknown) => {
    process.stderr.write(`ProofPR MCP error: ${errorText(error)}\n`);
    process.exitCode = 1;
  });
}
