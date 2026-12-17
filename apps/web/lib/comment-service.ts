import { createHash } from "node:crypto";
import { z } from "zod";
import { isValidRepo } from "./request-guards";
import {
  ReviewReportSchema,
  type Claim,
  type EvidenceRef,
  type ReviewReport,
} from "./report-schema";

const GITHUB_API_BASE = "https://api.github.com";
const DEFAULT_TIMEOUT_MS = 15_000;
const MAX_COMMENT_LENGTH = 65_000;
const MAX_COMMENT_PAGES = 10;
const COMMENTS_PER_PAGE = 100;

/**
 * Process-local in-flight guard. Prevents concurrent requests in this process
 * from posting the same report twice. A residual cross-process race remains
 * when multiple server instances post the same report at the same time; the
 * deterministic marker plus author-scoped duplicate lookup narrows, but does
 * not eliminate, that window.
 */
const inFlightComments = new Set<string>();

export const CommentRequestSchema = z.discriminatedUnion("mode", [
  z.object({
    mode: z.literal("preview"),
    report: ReviewReportSchema,
  }),
  z.object({
    mode: z.literal("post"),
    report: ReviewReportSchema,
    repo: z
      .string()
      .refine(isValidRepo, "repo must be in owner/name form"),
    prNumber: z.number().int().positive(),
    approved: z.literal(true),
  }),
]);

export type CommentRequest = z.infer<typeof CommentRequestSchema>;

export interface CommentHandlerDeps {
  env?: Record<string, string | undefined>;
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
}

export interface CommentHandlerResult {
  status: number;
  body: Record<string, unknown>;
}

/** Deterministic idempotency marker derived from a hash of the report. */
export function reportMarker(report: ReviewReport): string {
  const digest = createHash("sha256")
    .update(JSON.stringify(report))
    .digest("hex");
  return `<!-- proofpr:report-sha256:${digest} -->`;
}

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
}

/**
 * Breaks literal HTML comment openers in all untrusted text so report fields
 * can never emit a raw `<!-- proofpr:report-sha256:... -->` marker.
 */
function neutralizeMarkerOpen(text: string): string {
  return text.replace(/<!--/g, "<\u200b!--");
}

/** Escapes untrusted inline text for Markdown, mentions, and bare URLs. */
function escapeInline(text: string): string {
  const collapsed = neutralizeMarkerOpen(text.replace(/\s+/g, " ").trim());
  const escaped = escapeHtml(collapsed).replace(/@/g, "@\u200b");
  const noAutolinks = escaped
    .replace(/:\/\//g, ":\u200b//")
    .replace(/www\./gi, "www\u200b.");
  return noAutolinks.replace(/[\\`*_\[\]()#!|~>{}]/g, "\\$&");
}

function longestBacktickRun(text: string): number {
  const runs = text.match(/`+/g) ?? [];
  return runs.reduce((longest, run) => Math.max(longest, run.length), 0);
}

/**
 * Inline code span with raw content (CommonMark does not decode entities).
 * Uses a multi-backtick delimiter when content contains backticks.
 */
function codeSpan(text: string): string {
  const content = neutralizeMarkerOpen(text).replace(/\r\n?|\n/g, " ");
  const longest = longestBacktickRun(content);
  if (longest === 0) {
    return `\`${content}\``;
  }
  const delimiter = "`".repeat(longest + 1);
  const pad = content.startsWith("`") || content.endsWith("`") ? " " : "";
  return `${delimiter}${pad}${content}${pad}${delimiter}`;
}

/** Fenced code block with raw content and a fence longer than any backtick run. */
function codeBlock(text: string): string {
  const body = neutralizeMarkerOpen(text).replace(/\r\n?/g, "\n");
  const fence = "`".repeat(Math.max(3, longestBacktickRun(body) + 1));
  return `${fence}text\n${body}\n${fence}`;
}

function indentLines(text: string, spaces: number): string {
  const pad = " ".repeat(spaces);
  return text
    .split("\n")
    .map((line) => `${pad}${line}`)
    .join("\n");
}

function evidenceLocation(evidence: EvidenceRef): string {
  return evidence.lineEnd > evidence.lineStart
    ? `${evidence.path}:${evidence.lineStart}-${evidence.lineEnd}`
    : `${evidence.path}:${evidence.lineStart}`;
}

function formatClaim(claim: Claim, index: number): string[] {
  const lines: string[] = [];
  lines.push(`#### ${index + 1}. \`${claim.status}\` · \`${claim.kind}\``);
  lines.push("");
  lines.push(codeBlock(claim.quote));
  lines.push("");
  lines.push(`- **Rationale:** ${escapeInline(claim.rationale)}`);
  lines.push(`- **Confidence:** ${claim.confidence}`);
  if (claim.reason) {
    const detail = claim.reason.detail
      ? ` — ${escapeInline(claim.reason.detail)}`
      : "";
    lines.push(`- **Reason:** ${codeSpan(claim.reason.code)}${detail}`);
  }
  if (claim.evidence.length > 0) {
    lines.push("- **Evidence:**");
    for (const evidence of claim.evidence) {
      lines.push(
        `  - ${codeSpan(evidenceLocation(evidence))} (commit ${codeSpan(evidence.commitSha)})`
      );
      lines.push(indentLines(codeBlock(evidence.quote), 4));
    }
  }
  lines.push("");
  return lines;
}

/** Builds a concise, deterministic PR comment body for a review report. */
export function buildCommentMarkdown(report: ReviewReport): string {
  const lines: string[] = [];
  const title = escapeInline(report.input.title) || "(untitled PR)";
  lines.push(`## ProofPR review: ${title}`);
  lines.push("");
  lines.push(
    `**Summary:** ${report.summary.total} claims — ${report.summary.supported} supported, ${report.summary.contradicted} contradicted, ${report.summary.insufficient} insufficient evidence`
  );
  lines.push(
    `**Revision:** ${codeSpan(report.input.baseSha.slice(0, 7))}..${codeSpan(report.input.headSha.slice(0, 7))}`
  );
  lines.push("");
  lines.push("### Claims");
  lines.push("");
  report.claims.forEach((claim, index) => {
    lines.push(...formatClaim(claim, index));
  });
  if (report.warnings.length > 0) {
    lines.push("### Warnings");
    lines.push("");
    for (const warning of report.warnings) {
      lines.push(`- ${escapeInline(warning)}`);
    }
    lines.push("");
  }
  lines.push("### Budget");
  lines.push("");
  lines.push(
    `- Model calls: ${report.budget.modelCalls}/${report.budget.maxModelCalls}`
  );
  lines.push(
    `- Tokens: ${report.budget.tokensUsed}/${report.budget.maxTokens}`
  );
  lines.push(
    `- Reflections: ${report.budget.reflectionCount}/${report.budget.maxReflections}`
  );
  lines.push(`- Exhausted: ${report.budget.exhausted ? "yes" : "no"}`);
  lines.push("");
  lines.push(reportMarker(report));
  return `${lines.join("\n")}\n`;
}

class GitHubApiError extends Error {
  constructor(readonly userMessage: string) {
    super(userMessage);
    this.name = "GitHubApiError";
  }
}

class GitHubTimeoutError extends Error {
  constructor() {
    super("GitHub request timed out");
    this.name = "GitHubTimeoutError";
  }
}

function formatIssues(error: z.ZodError): string {
  return error.issues
    .slice(0, 6)
    .map((issue) => {
      const path = issue.path.length > 0 ? issue.path.join(".") : "request";
      return `${path}: ${issue.message}`;
    })
    .join("; ");
}

function sanitizeMessage(message: string, secret: string): string {
  let output = message;
  if (secret.length > 0) {
    output = output.split(secret).join("[REDACTED]");
  }
  output = output.replace(
    /(?:gh[pousr]_[A-Za-z0-9_]{8,}|github_pat_[A-Za-z0-9_]+)/g,
    "[REDACTED]"
  );
  return output.replace(/[\r\n]+/g, " ").slice(0, 240);
}

interface GitHubResponse {
  data: unknown;
  linkHeader: string | null;
}

async function githubRequest(
  fetchImpl: typeof fetch,
  url: string,
  init: RequestInit,
  timeoutMs: number
): Promise<GitHubResponse> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    let response: Response;
    try {
      response = await fetchImpl(url, { ...init, signal: controller.signal });
    } catch (error) {
      if (
        controller.signal.aborted ||
        (error instanceof Error && error.name === "AbortError")
      ) {
        throw new GitHubTimeoutError();
      }
      throw error;
    }
    if (!response.ok) {
      throw new GitHubApiError(
        `GitHub API request failed with status ${response.status}`
      );
    }
    let data: unknown;
    try {
      data = await response.json();
    } catch (error) {
      if (
        controller.signal.aborted ||
        (error instanceof Error && error.name === "AbortError")
      ) {
        throw new GitHubTimeoutError();
      }
      throw new GitHubApiError("GitHub API returned an unexpected response");
    }
    return { data, linkHeader: response.headers.get("link") };
  } finally {
    clearTimeout(timer);
  }
}

async function fetchViewerLogin(
  fetchImpl: typeof fetch,
  headers: Record<string, string>,
  timeoutMs: number
): Promise<string> {
  const response = await githubRequest(
    fetchImpl,
    `${GITHUB_API_BASE}/user`,
    { method: "GET", headers },
    timeoutMs
  );
  if (
    typeof response.data !== "object" ||
    response.data === null ||
    !("login" in response.data) ||
    typeof response.data.login !== "string" ||
    response.data.login.length === 0
  ) {
    throw new GitHubApiError("GitHub API returned an unexpected response");
  }
  return response.data.login;
}

function isDuplicateComment(
  comment: unknown,
  marker: string,
  login: string
): comment is { html_url?: unknown } {
  if (typeof comment !== "object" || comment === null) {
    return false;
  }
  if (!("body" in comment) || typeof comment.body !== "string") {
    return false;
  }
  if (!comment.body.includes(marker)) {
    return false;
  }
  if (
    !("user" in comment) ||
    typeof comment.user !== "object" ||
    comment.user === null
  ) {
    return false;
  }
  if (!("login" in comment.user)) {
    return false;
  }
  return comment.user.login === login;
}

function nextCommentsUrl(linkHeader: string | null): string | null {
  if (!linkHeader) {
    return null;
  }
  const match = /<([^>]+)>;\s*rel="next"/i.exec(linkHeader);
  if (!match?.[1]) {
    return null;
  }
  try {
    const next = new URL(match[1]);
    return next.origin === GITHUB_API_BASE ? next.toString() : null;
  } catch {
    return null;
  }
}

export async function handleCommentRequest(
  input: unknown,
  deps: CommentHandlerDeps = {}
): Promise<CommentHandlerResult> {
  const parsed = CommentRequestSchema.safeParse(input);
  if (!parsed.success) {
    return {
      status: 400,
      body: {
        ok: false,
        error: `Invalid request: ${formatIssues(parsed.error)}`,
      },
    };
  }
  const request = parsed.data;
  const markdown = buildCommentMarkdown(request.report);

  if (request.mode === "preview") {
    return {
      status: 200,
      body: { ok: true, dryRun: true, preview: markdown },
    };
  }

  const env = deps.env ?? process.env;
  const token = (env.PROOFPR_GITHUB_TOKEN ?? "").trim();
  const allowComments = env.PROOFPR_ALLOW_COMMENTS === "1";
  if (!allowComments || token.length === 0) {
    return {
      status: 200,
      body: { ok: true, dryRun: true, preview: markdown },
    };
  }

  if (markdown.length > MAX_COMMENT_LENGTH) {
    return {
      status: 413,
      body: {
        ok: false,
        error: `Generated comment is too large (${markdown.length} characters; limit is ${MAX_COMMENT_LENGTH}).`,
      },
    };
  }

  const fetchImpl = deps.fetchImpl ?? globalThis.fetch;
  if (typeof fetchImpl !== "function") {
    return {
      status: 502,
      body: { ok: false, error: "GitHub request failed: fetch unavailable" },
    };
  }
  const timeoutMs =
    typeof deps.timeoutMs === "number" && deps.timeoutMs > 0
      ? deps.timeoutMs
      : DEFAULT_TIMEOUT_MS;
  const { repo, prNumber } = request;
  const headers: Record<string, string> = {
    Authorization: `Bearer ${token}`,
    Accept: "application/vnd.github+json",
    "X-GitHub-Api-Version": "2022-11-28",
    "User-Agent": "proofpr-web",
  };
  const marker = reportMarker(request.report);
  const inFlightKey = `${repo}#${prNumber}:${marker}`;

  if (inFlightComments.has(inFlightKey)) {
    return {
      status: 409,
      body: {
        ok: false,
        error: "A comment post for this report is already in progress.",
      },
    };
  }
  inFlightComments.add(inFlightKey);

  try {
    const login = await fetchViewerLogin(fetchImpl, headers, timeoutMs);
    const commentsBase = `${GITHUB_API_BASE}/repos/${repo}/issues/${prNumber}/comments`;
    const seenUrls = new Set<string>();
    let page = 1;
    let nextUrl: string | null = `${commentsBase}?per_page=${COMMENTS_PER_PAGE}`;
    while (nextUrl && page <= MAX_COMMENT_PAGES && !seenUrls.has(nextUrl)) {
      seenUrls.add(nextUrl);
      const response = await githubRequest(
        fetchImpl,
        nextUrl,
        { method: "GET", headers },
        timeoutMs
      );
      if (!Array.isArray(response.data)) {
        throw new GitHubApiError("GitHub API returned an unexpected response");
      }
      const duplicate = response.data.find((comment) =>
        isDuplicateComment(comment, marker, login)
      );
      if (duplicate) {
        const url =
          typeof duplicate.html_url === "string" ? duplicate.html_url : "";
        return { status: 200, body: { ok: true, alreadyPosted: true, url } };
      }
      const linkedNext = nextCommentsUrl(response.linkHeader);
      if (linkedNext) {
        nextUrl = linkedNext;
      } else if (
        response.data.length >= COMMENTS_PER_PAGE &&
        page < MAX_COMMENT_PAGES
      ) {
        nextUrl = `${commentsBase}?per_page=${COMMENTS_PER_PAGE}&page=${page + 1}`;
      } else {
        nextUrl = null;
      }
      page += 1;
    }

    const created = await githubRequest(
      fetchImpl,
      commentsBase,
      {
        method: "POST",
        headers: { ...headers, "Content-Type": "application/json" },
        body: JSON.stringify({ body: markdown }),
      },
      timeoutMs
    );
    if (
      typeof created.data !== "object" ||
      created.data === null ||
      !("id" in created.data)
    ) {
      throw new GitHubApiError("GitHub API returned an unexpected response");
    }
    const url =
      "html_url" in created.data && typeof created.data.html_url === "string"
        ? created.data.html_url
        : "";
    return {
      status: 201,
      body: {
        ok: true,
        dryRun: false,
        url,
        commentId: created.data.id,
      },
    };
  } catch (error) {
    if (error instanceof GitHubTimeoutError) {
      return {
        status: 504,
        body: { ok: false, error: "GitHub request timed out" },
      };
    }
    if (error instanceof GitHubApiError) {
      return {
        status: 502,
        body: { ok: false, error: error.userMessage },
      };
    }
    const message = error instanceof Error ? error.message : "unknown error";
    return {
      status: 502,
      body: {
        ok: false,
        error: sanitizeMessage(`GitHub request failed: ${message}`, token),
      },
    };
  } finally {
    inFlightComments.delete(inFlightKey);
  }
}

export { MAX_COMMENT_LENGTH };
