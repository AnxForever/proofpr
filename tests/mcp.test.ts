import { execFileSync } from "node:child_process";
import {
  mkdirSync,
  mkdtempSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { afterEach, describe, expect, it } from "vitest";
import { createProofPrMcpServer } from "../src/mcp.js";
import type { ReviewReport } from "../src/schema.js";

const tempDirs: string[] = [];
const clients: Client[] = [];

function git(cwd: string, args: string[]): string {
  return execFileSync("git", args, {
    cwd,
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
  }).trim();
}

function createRepo(): string {
  const dir = mkdtempSync(join(tmpdir(), "proofpr-mcp-"));
  tempDirs.push(dir);
  git(dir, ["init", "-q"]);
  git(dir, ["config", "user.name", "ProofPR Test"]);
  git(dir, ["config", "user.email", "proofpr@example.com"]);
  git(dir, ["config", "core.autocrlf", "false"]);
  mkdirSync(join(dir, "src"), { recursive: true });
  writeFileSync(join(dir, "src", "parser.ts"), "export const x = 1;\n", "utf8");
  git(dir, ["add", "."]);
  git(dir, ["commit", "-q", "-m", "initial"]);
  mkdirSync(join(dir, "tests"), { recursive: true });
  writeFileSync(
    join(dir, "src", "parser.ts"),
    "export const x = 1;\nexport function parse() {}\n",
    "utf8"
  );
  writeFileSync(
    join(dir, "tests", "parser.test.ts"),
    "import { test } from 'vitest';\ntest('parse', () => {});\n",
    "utf8"
  );
  git(dir, ["add", "."]);
  git(dir, ["commit", "-q", "-m", "Adds tests for parser", "-m", "Adds unit tests for the parser."]);
  return dir;
}

async function connectClient(): Promise<Client> {
  const server = createProofPrMcpServer({ env: {} });
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  const client = new Client({ name: "proofpr-test", version: "1.0.0" });
  await Promise.all([server.connect(serverTransport), client.connect(clientTransport)]);
  clients.push(client);
  return client;
}

function firstText(result: unknown): string {
  const content = (result as { content?: unknown }).content;
  expect(Array.isArray(content)).toBe(true);
  const first = (content as Array<{ type?: string; text?: string }>)[0];
  expect(first?.type).toBe("text");
  return first?.text ?? "";
}

afterEach(async () => {
  while (clients.length > 0) {
    const client = clients.pop();
    if (client) {
      await client.close();
    }
  }
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) {
      rmSync(dir, { recursive: true, force: true });
    }
  }
});

describe("ProofPR MCP server", () => {
  it("lists read-only agent tools", async () => {
    const client = await connectClient();
    const { tools } = await client.listTools();
    expect(tools.map((tool) => tool.name).sort()).toEqual([
      "extract_claims",
      "review_pr_claims",
      "verify_claim",
    ]);
    for (const tool of tools) {
      expect(tool.annotations?.readOnlyHint).toBe(true);
      expect(tool.annotations?.destructiveHint).toBe(false);
    }
  });

  it("extracts claim drafts from text", async () => {
    const client = await connectClient();
    const result = await client.callTool({
      name: "extract_claims",
      arguments: {
        title: "Adds tests for parser",
        body: "Updates docs for parser.",
      },
    });
    expect(result.isError).not.toBe(true);
    const parsed = JSON.parse(firstText(result)) as {
      claims: Array<{ kind: string }>;
    };
    expect(parsed.claims.map((claim) => claim.kind)).toEqual([
      "adds_tests",
      "updates_docs",
    ]);
  });

  it("reviews a local PR diff and returns ReviewReport JSON", async () => {
    const repo = createRepo();
    const client = await connectClient();
    const result = await client.callTool({
      name: "review_pr_claims",
      arguments: {
        repoPath: repo,
        baseRef: "HEAD~1",
        headRef: "HEAD",
      },
    });
    expect(result.isError).not.toBe(true);
    const report = JSON.parse(firstText(result)) as ReviewReport;
    expect(report.input.title).toBe("Adds tests for parser");
    expect(report.summary.total).toBe(2);
    expect(report.claims[0]?.status).toBe("supported");
    expect(report.claims[0]?.evidence[0]?.path).toBeTruthy();
  });

  it("verifies one explicit claim and returns one report", async () => {
    const repo = createRepo();
    const client = await connectClient();
    const result = await client.callTool({
      name: "verify_claim",
      arguments: {
        repoPath: repo,
        baseRef: "HEAD~1",
        headRef: "HEAD",
        quote: "Adds tests for parser",
      },
    });
    expect(result.isError).not.toBe(true);
    const report = JSON.parse(firstText(result)) as ReviewReport;
    expect(report.summary.total).toBe(1);
    expect(report.claims[0]?.status).toBe("supported");
  });

  it("returns a safe tool error instead of throwing on invalid input", async () => {
    const client = await connectClient();
    const result = await client.callTool({
      name: "review_pr_claims",
      arguments: {
        repoPath: "D:/proofpr/definitely-missing-repository",
        baseRef: "HEAD~1",
        headRef: "HEAD",
      },
    });
    expect(result.isError).toBe(true);
    expect(firstText(result)).toContain("ProofPR error:");
  });
});
