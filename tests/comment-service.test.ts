import { afterEach, describe, expect, it, vi } from "vitest";
import { POST } from "../apps/web/app/api/comment/route.js";
import {
  buildCommentMarkdown,
  handleCommentRequest,
  MAX_COMMENT_LENGTH,
  reportMarker,
} from "../apps/web/lib/comment-service.js";
import {
  isLocalHost,
  isValidRepo,
} from "../apps/web/lib/request-guards.js";
import type { ReviewReport } from "../apps/web/lib/report-schema.js";
import { SAMPLE_REPORT } from "../apps/web/lib/sample-report.js";

const TOKEN = "ghp_testtokenvalue1234567890abcdef";
const APPROVAL_TOKEN = "approval-secret-value-1234567890";
const ENABLED_ENV = {
  PROOFPR_ALLOW_COMMENTS: "1",
  PROOFPR_GITHUB_TOKEN: TOKEN,
};
const BOT_LOGIN = "proofpr-review-bot";

interface FetchCall {
  url: string;
  init: RequestInit;
}

function jsonResponse(
  body: unknown,
  status = 200,
  headers: Record<string, string> = {}
): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json", ...headers },
  });
}

function mockFetch(
  handler: (call: FetchCall, index: number) => Response | Promise<Response>
): { fetchImpl: typeof fetch; calls: FetchCall[] } {
  const calls: FetchCall[] = [];
  const fetchImpl: typeof fetch = async (input, init) => {
    const call: FetchCall = { url: String(input), init: init ?? {} };
    calls.push(call);
    return handler(call, calls.length - 1);
  };
  return { fetchImpl, calls };
}

function neverCalledFetch(calls: FetchCall[]): typeof fetch {
  return async (input, init) => {
    calls.push({ url: String(input), init: init ?? {} });
    throw new Error("fetch should not be called");
  };
}

function standardSuccessFetch(commentUrl: string): {
  fetchImpl: typeof fetch;
  calls: FetchCall[];
} {
  return mockFetch((_call, index) => {
    if (index === 0) {
      return jsonResponse({ login: BOT_LOGIN });
    }
    if (index === 1) {
      return jsonResponse([]);
    }
    return jsonResponse({ id: 99, html_url: commentUrl }, 201);
  });
}

const POST_INPUT = {
  mode: "post" as const,
  report: SAMPLE_REPORT,
  repo: "octocat/hello-world",
  prNumber: 42,
  approved: true as const,
};

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe("request guards", () => {
  it("accepts only strict owner/name repo slugs", () => {
    for (const good of [
      "octocat/hello-world",
      "a/b",
      "my.org/my_repo-1",
      "Team.Name/repo.name",
    ]) {
      expect(isValidRepo(good)).toBe(true);
    }
    for (const bad of [
      "../..",
      "owner/..",
      "foo/.",
      "owner/...",
      "owner/a..b",
      "owner/.",
      "owner",
      "a/b/c",
      "https://github.com/a/b",
      "owner/name?x=1",
      "owner/name#frag",
      "owner /name",
      "owner/na me",
      "",
      "/",
      "owner/",
      "/repo",
    ]) {
      expect(isValidRepo(bad)).toBe(false);
    }
  });

  it("recognizes only loopback Host values", () => {
    for (const good of [
      "localhost",
      "localhost:3000",
      "LOCALHOST:3000",
      "127.0.0.1",
      "127.0.0.1:8080",
      "[::1]",
      "[::1]:3000",
    ]) {
      expect(isLocalHost(good)).toBe(true);
    }
    for (const bad of [
      "evil.example",
      "localhost.evil.example",
      "127.0.0.1.evil.example",
      "0.0.0.0",
      "localhost:abc",
      "localhost:",
      "[::1]x",
      "[::1]:",
      "localhost:80:90",
      "localhost@evil.example",
      "",
      null,
      undefined,
    ]) {
      expect(isLocalHost(bad)).toBe(false);
    }
  });
});

describe("buildCommentMarkdown", () => {
  it("includes summary, claims, evidence, reasons, budget, and marker", () => {
    const markdown = buildCommentMarkdown(SAMPLE_REPORT);
    expect(markdown).toContain("3 claims");
    expect(markdown).toContain("1 supported");
    expect(markdown).toContain("1 contradicted");
    expect(markdown).toContain("1 insufficient evidence");
    expect(markdown).toContain("`supported` · `adds_api`");
    expect(markdown).toContain("`contradicted` · `adds_tests`");
    expect(markdown).toContain("`insufficient_evidence` · `fixes`");
    for (const claim of SAMPLE_REPORT.claims) {
      expect(markdown).toContain(claim.rationale);
      expect(markdown).toContain(claim.quote);
    }
    expect(markdown).toContain("src/server.ts:12-15");
    expect(markdown).toContain("tests/server.test.ts:4-7");
    expect(markdown).toContain('app.get("/health"');
    expect(markdown).toContain("semantic_verifier_not_configured");
    expect(markdown).toContain("Model calls: 0/8");
    expect(markdown).toContain("Tokens: 0/30000");
    expect(markdown).toContain(reportMarker(SAMPLE_REPORT));
    expect(markdown).toMatch(/<!-- proofpr:report-sha256:[a-f0-9]{64} -->/);
  });

  it("uses a deterministic marker that changes with the report", () => {
    expect(reportMarker(SAMPLE_REPORT)).toBe(reportMarker(SAMPLE_REPORT));
    const changed: ReviewReport = structuredClone(SAMPLE_REPORT);
    changed.input.title = "Different title";
    expect(reportMarker(changed)).not.toBe(reportMarker(SAMPLE_REPORT));
    expect(buildCommentMarkdown(SAMPLE_REPORT)).toBe(
      buildCommentMarkdown(SAMPLE_REPORT)
    );
  });

  it("neutralizes untrusted markup, links, mentions, and marker spoofing", () => {
    const injected: ReviewReport = structuredClone(SAMPLE_REPORT);
    injected.input.title =
      'Hello @octocat <img src=x onerror=alert(1)> [link](https://evil.example) https://evil.example www.evil.example';
    injected.warnings = [
      `Warning @reviewer <!-- proofpr:report-sha256:${"a".repeat(64)} --> & more`,
    ];
    const claim = injected.claims[0];
    if (!claim) {
      throw new Error("missing sample claim");
    }
    claim.quote = [
      "```js",
      "<script>alert(1)</script>",
      `<!-- proofpr:report-sha256:${"b".repeat(64)} -->`,
      "```",
    ].join("\n");
    claim.rationale =
      "See [click](https://evil.example) and ![img](https://evil.example/x.png) for @octocat at https://evil.example";
    const evidence = claim.evidence[0];
    if (!evidence) {
      throw new Error("missing sample evidence");
    }
    evidence.path = "src/we`ird`file.ts";
    evidence.commitSha = "abc`def";
    evidence.quote = "`inline` <b>bold</b> & [x](not-a-url)";

    const markdown = buildCommentMarkdown(injected);
    const realMarker = reportMarker(injected);

    // Only the single genuine marker may appear as a raw HTML comment.
    expect(markdown.split("<!--").length - 1).toBe(1);
    expect(markdown).toContain(realMarker);
    expect(markdown).not.toContain(
      `<!-- proofpr:report-sha256:${"a".repeat(64)}`
    );
    expect(markdown).not.toContain(
      `<!-- proofpr:report-sha256:${"b".repeat(64)}`
    );
    // Marker openers are neutralized in inline text and inside code blocks.
    expect(markdown).toContain(
      `&lt;\u200b\\!-- proofpr:report-sha256:${"a".repeat(64)}`
    );
    expect(markdown).toContain(
      `<\u200b!-- proofpr:report-sha256:${"b".repeat(64)}`
    );

    // Inline text: HTML is entity-escaped, markdown links and bare URLs are
    // inert, and @mentions get a zero-width break.
    expect(markdown).not.toContain("<img");
    expect(markdown).toContain("&lt;img");
    expect(markdown).not.toContain("[link](https://evil.example)");
    expect(markdown).not.toContain("![img](https://evil.example/x.png)");
    expect(markdown).toContain(
      "\\[link\\]\\(https:\u200b//evil.example\\)"
    );
    expect(markdown).toContain("\\[click\\]");
    expect(markdown).not.toContain("https://evil.example");
    expect(markdown).not.toContain("www.evil.example");
    expect(markdown).toContain("https:\u200b//evil.example");
    expect(markdown).toContain("www\u200b.evil.example");
    expect(markdown).not.toContain("@octocat");
    expect(markdown).not.toContain("@reviewer");
    expect(markdown).toContain("@\u200boctocat");
    expect(markdown).toContain("@\u200breviewer");

    // Fenced code blocks keep raw code content but grow the fence past any
    // backtick run, so the embedded script/backticks stay inert code.
    expect(markdown).toContain("````text\n```js\n<script>alert(1)</script>");
    expect(markdown).toContain("\n````\n");
    expect(markdown).toContain("`inline` <b>bold</b> & [x](not-a-url)");
    // Code spans grow their delimiter for backticks in path and commit.
    expect(markdown).toContain("``src/we`ird`file.ts:12-15``");
    expect(markdown).toContain("``abc`def``");
  });

  it("keeps raw code text in code spans and fenced blocks", () => {
    const report: ReviewReport = structuredClone(SAMPLE_REPORT);
    const claim = report.claims[0];
    if (!claim) {
      throw new Error("missing sample claim");
    }
    claim.quote = 'const ok = (a && b) => Array<T>; // <raw> & "quoted"';
    const evidence = claim.evidence[0];
    if (!evidence) {
      throw new Error("missing sample evidence");
    }
    evidence.path = "src/Array<T>.ts";
    evidence.commitSha = "abc=>def";
    evidence.quote = "if (a && b) return <T>value;";

    const markdown = buildCommentMarkdown(report);
    expect(markdown).toContain(claim.quote);
    expect(markdown).toContain(evidence.quote);
    expect(markdown).toContain("`src/Array<T>.ts:12-15`");
    expect(markdown).toContain("`abc=>def`");
    expect(markdown).not.toContain("&amp;");
    expect(markdown).not.toContain("&lt;");
    expect(markdown).not.toContain("&gt;");
  });

  it("neutralizes marker openers inside code spans (path and commit)", () => {
    const report: ReviewReport = structuredClone(SAMPLE_REPORT);
    const claim = report.claims[0];
    if (!claim) {
      throw new Error("missing sample claim");
    }
    const evidence = claim.evidence[0];
    if (!evidence) {
      throw new Error("missing sample evidence");
    }
    const spoof = `<!-- proofpr:report-sha256:${"c".repeat(64)} -->`;
    evidence.path = `src/${spoof}.ts`;
    evidence.commitSha = `sha-${spoof}`;
    claim.rationale = `Rationale ${spoof}`;

    const markdown = buildCommentMarkdown(report);
    expect(markdown.split("<!--").length - 1).toBe(1);
    expect(markdown).not.toContain(
      `<!-- proofpr:report-sha256:${"c".repeat(64)}`
    );
    expect(markdown).toContain("<\u200b!-- proofpr:report-sha256:");
  });
});

describe("handleCommentRequest validation", () => {
  it("rejects post without approved: true", async () => {
    const calls: FetchCall[] = [];
    const fetchImpl = neverCalledFetch(calls);
    const variants: unknown[] = [
      { ...POST_INPUT, approved: false },
      { ...POST_INPUT, approved: "true" },
    ];
    const withoutApproved: Record<string, unknown> = { ...POST_INPUT };
    delete withoutApproved.approved;
    for (const candidate of [...variants, withoutApproved]) {
      const result = await handleCommentRequest(candidate, {
        env: ENABLED_ENV,
        fetchImpl,
      });
      expect(result.status).toBe(400);
      expect(result.body.ok).toBe(false);
      expect(typeof result.body.error).toBe("string");
    }
    expect(calls).toHaveLength(0);
  });

  it("rejects invalid repo and prNumber values", async () => {
    const calls: FetchCall[] = [];
    const fetchImpl = neverCalledFetch(calls);
    const badRepos = [
      "https://github.com/octocat/hello",
      "octocat",
      "octocat/hello/extra",
      "octocat/hello?x=1",
      "../..",
      "owner/..",
      "foo/.",
      "owner/...",
      "",
    ];
    for (const repo of badRepos) {
      const result = await handleCommentRequest(
        { ...POST_INPUT, repo },
        { env: ENABLED_ENV, fetchImpl }
      );
      expect(result.status).toBe(400);
    }
    for (const prNumber of [0, -1, 1.5, "42", null]) {
      const result = await handleCommentRequest(
        { ...POST_INPUT, prNumber },
        { env: ENABLED_ENV, fetchImpl }
      );
      expect(result.status).toBe(400);
    }
    const badMode = await handleCommentRequest(
      { ...POST_INPUT, mode: "delete" },
      { env: ENABLED_ENV, fetchImpl }
    );
    expect(badMode.status).toBe(400);
    const nullInput = await handleCommentRequest(null, {
      env: ENABLED_ENV,
      fetchImpl,
    });
    expect(nullInput.status).toBe(400);
    expect(calls).toHaveLength(0);
  });

  it("rejects an invalid report payload", async () => {
    const result = await handleCommentRequest({
      mode: "preview",
      report: { schemaVersion: "1" },
    });
    expect(result.status).toBe(400);
    expect(result.body.ok).toBe(false);
  });
});

describe("handleCommentRequest preview and dry-run", () => {
  it("preview returns 200 dry-run preview without needing a token or fetch", async () => {
    const calls: FetchCall[] = [];
    const result = await handleCommentRequest(
      { mode: "preview", report: SAMPLE_REPORT },
      { env: ENABLED_ENV, fetchImpl: neverCalledFetch(calls) }
    );
    expect(result.status).toBe(200);
    expect(result.body).toEqual({
      ok: true,
      dryRun: true,
      preview: buildCommentMarkdown(SAMPLE_REPORT),
    });
    expect(calls).toHaveLength(0);
  });

  it("post returns a dry-run preview when comments are not enabled", async () => {
    const cases: Array<Record<string, string | undefined>> = [
      {},
      { PROOFPR_ALLOW_COMMENTS: "1" },
      { PROOFPR_ALLOW_COMMENTS: "1", PROOFPR_GITHUB_TOKEN: "   " },
      { PROOFPR_GITHUB_TOKEN: TOKEN },
      { PROOFPR_ALLOW_COMMENTS: "true", PROOFPR_GITHUB_TOKEN: TOKEN },
    ];
    for (const env of cases) {
      const calls: FetchCall[] = [];
      const result = await handleCommentRequest(POST_INPUT, {
        env,
        fetchImpl: neverCalledFetch(calls),
      });
      expect(result.status).toBe(200);
      expect(result.body).toEqual({
        ok: true,
        dryRun: true,
        preview: buildCommentMarkdown(SAMPLE_REPORT),
      });
      expect(JSON.stringify(result.body)).not.toContain(TOKEN);
      expect(calls).toHaveLength(0);
    }
  });

  it("rejects oversized comments with 413 only when real posting would run", async () => {
    const huge: ReviewReport = structuredClone(SAMPLE_REPORT);
    const claim = huge.claims[0];
    if (!claim) {
      throw new Error("missing sample claim");
    }
    claim.rationale = "x".repeat(MAX_COMMENT_LENGTH + 1000);
    expect(buildCommentMarkdown(huge).length).toBeGreaterThan(MAX_COMMENT_LENGTH);

    // Preview always returns the preview, even over the size limit.
    const preview = await handleCommentRequest({
      mode: "preview",
      report: huge,
    });
    expect(preview.status).toBe(200);
    expect(preview.body.dryRun).toBe(true);
    expect(typeof preview.body.preview).toBe("string");

    // Post with posting disabled returns a dry-run preview, not 413.
    const dryCalls: FetchCall[] = [];
    const dryRun = await handleCommentRequest(
      { ...POST_INPUT, report: huge },
      { env: {}, fetchImpl: neverCalledFetch(dryCalls) }
    );
    expect(dryRun.status).toBe(200);
    expect(dryRun.body.dryRun).toBe(true);
    expect(typeof dryRun.body.preview).toBe("string");
    expect(dryCalls).toHaveLength(0);

    // Post when real posting is enabled is rejected before any fetch.
    const calls: FetchCall[] = [];
    const result = await handleCommentRequest(
      { ...POST_INPUT, report: huge },
      { env: ENABLED_ENV, fetchImpl: neverCalledFetch(calls) }
    );
    expect(result.status).toBe(413);
    expect(result.body.ok).toBe(false);
    expect(String(result.body.error).toLowerCase()).toContain("too large");
    expect(calls).toHaveLength(0);
  });
});

describe("handleCommentRequest GitHub posting", () => {
  it("returns alreadyPosted without POST when the marker exists for the current user", async () => {
    const marker = reportMarker(SAMPLE_REPORT);
    const { fetchImpl, calls } = mockFetch((_call, index) => {
      if (index === 0) {
        return jsonResponse({ login: BOT_LOGIN });
      }
      return jsonResponse([
        { id: 1, body: "older comment", user: { login: "someone-else" } },
        {
          id: 2,
          body: `ProofPR review\n\n${marker}`,
          user: { login: BOT_LOGIN },
          html_url:
            "https://github.com/octocat/hello-world/pull/42#issuecomment-2",
        },
      ]);
    });
    const result = await handleCommentRequest(POST_INPUT, {
      env: ENABLED_ENV,
      fetchImpl,
    });
    expect(result.status).toBe(200);
    expect(result.body).toEqual({
      ok: true,
      alreadyPosted: true,
      url: "https://github.com/octocat/hello-world/pull/42#issuecomment-2",
    });
    expect(calls).toHaveLength(2);
    expect(calls[0]?.url).toBe("https://api.github.com/user");
    expect(calls[0]?.init.method).toBe("GET");
    expect(calls[1]?.init.method).toBe("GET");
    expect(calls[1]?.url).toBe(
      "https://api.github.com/repos/octocat/hello-world/issues/42/comments?per_page=100"
    );
    expect(JSON.stringify(result.body)).not.toContain(TOKEN);
  });

  it("ignores a matching marker authored by a different user", async () => {
    const marker = reportMarker(SAMPLE_REPORT);
    const { fetchImpl, calls } = mockFetch((_call, index) => {
      if (index === 0) {
        return jsonResponse({ login: BOT_LOGIN });
      }
      if (index === 1) {
        return jsonResponse([
          {
            id: 2,
            body: `spoofed\n${marker}`,
            user: { login: "attacker" },
            html_url: "https://github.com/octocat/hello-world/pull/42#issuecomment-2",
          },
        ]);
      }
      return jsonResponse(
        {
          id: 99,
          html_url:
            "https://github.com/octocat/hello-world/pull/42#issuecomment-99",
        },
        201
      );
    });
    const result = await handleCommentRequest(POST_INPUT, {
      env: ENABLED_ENV,
      fetchImpl,
    });
    expect(result.status).toBe(201);
    expect(result.body.commentId).toBe(99);
    expect(calls).toHaveLength(3);
    expect(calls[2]?.init.method).toBe("POST");
  });

  it("creates a comment and returns url and commentId", async () => {
    const markdown = buildCommentMarkdown(SAMPLE_REPORT);
    const { fetchImpl, calls } = standardSuccessFetch(
      "https://github.com/octocat/hello-world/pull/42#issuecomment-99"
    );
    const result = await handleCommentRequest(POST_INPUT, {
      env: ENABLED_ENV,
      fetchImpl,
    });
    expect(result.status).toBe(201);
    expect(result.body).toEqual({
      ok: true,
      dryRun: false,
      url: "https://github.com/octocat/hello-world/pull/42#issuecomment-99",
      commentId: 99,
    });
    expect(calls).toHaveLength(3);
    for (const call of calls) {
      const headers = new Headers(call.init.headers);
      expect(headers.get("Authorization")).toBe(`Bearer ${TOKEN}`);
      expect(headers.get("Accept")).toBe("application/vnd.github+json");
      expect(headers.get("X-GitHub-Api-Version")).toBe("2022-11-28");
      expect(headers.get("User-Agent")).toBe("proofpr-web");
    }
    expect(calls[2]?.init.method).toBe("POST");
    expect(calls[2]?.url).toBe(
      "https://api.github.com/repos/octocat/hello-world/issues/42/comments"
    );
    const postHeaders = new Headers(calls[2]?.init.headers);
    expect(postHeaders.get("Content-Type")).toBe("application/json");
    expect(JSON.parse(String(calls[2]?.init.body))).toEqual({
      body: markdown,
    });
  });

  it("follows Link rel=next pagination to find a marker on a later page", async () => {
    const marker = reportMarker(SAMPLE_REPORT);
    const pageOne = Array.from({ length: 100 }, (_item, index) => ({
      id: index,
      body: "noise",
      user: { login: "someone-else" },
    }));
    const pageTwoUrl =
      "https://api.github.com/repos/octocat/hello-world/issues/42/comments?per_page=100&page=2";
    const { fetchImpl, calls } = mockFetch((_call, index) => {
      if (index === 0) {
        return jsonResponse({ login: BOT_LOGIN });
      }
      if (index === 1) {
        return jsonResponse(pageOne, 200, {
          Link: `<${pageTwoUrl}>; rel="next", <${pageTwoUrl}>; rel="last"`,
        });
      }
      return jsonResponse([
        {
          id: 500,
          body: `report\n${marker}`,
          user: { login: BOT_LOGIN },
          html_url:
            "https://github.com/octocat/hello-world/pull/42#issuecomment-500",
        },
      ]);
    });
    const result = await handleCommentRequest(POST_INPUT, {
      env: ENABLED_ENV,
      fetchImpl,
    });
    expect(result.status).toBe(200);
    expect(result.body.alreadyPosted).toBe(true);
    expect(result.body.url).toBe(
      "https://github.com/octocat/hello-world/pull/42#issuecomment-500"
    );
    expect(calls).toHaveLength(3);
    expect(calls[2]?.url).toBe(pageTwoUrl);
    expect(calls.some((call) => call.init.method === "POST")).toBe(false);
  });

  it("falls back to page increments when a full page has no Link header", async () => {
    const marker = reportMarker(SAMPLE_REPORT);
    const pageOne = Array.from({ length: 100 }, (_item, index) => ({
      id: index,
      body: "noise",
      user: { login: "someone-else" },
    }));
    const { fetchImpl, calls } = mockFetch((_call, index) => {
      if (index === 0) {
        return jsonResponse({ login: BOT_LOGIN });
      }
      if (index === 1) {
        return jsonResponse(pageOne);
      }
      return jsonResponse([
        {
          id: 501,
          body: marker,
          user: { login: BOT_LOGIN },
          html_url:
            "https://github.com/octocat/hello-world/pull/42#issuecomment-501",
        },
      ]);
    });
    const result = await handleCommentRequest(POST_INPUT, {
      env: ENABLED_ENV,
      fetchImpl,
    });
    expect(result.status).toBe(200);
    expect(result.body.alreadyPosted).toBe(true);
    expect(calls).toHaveLength(3);
    expect(calls[2]?.url).toBe(
      "https://api.github.com/repos/octocat/hello-world/issues/42/comments?per_page=100&page=2"
    );
  });

  it("maps non-2xx responses to a safe 502 without leaking the token", async () => {
    const { fetchImpl } = mockFetch(
      () =>
        new Response(
          JSON.stringify({ message: `bad credentials for ${TOKEN}` }),
          { status: 500 }
        )
    );
    const result = await handleCommentRequest(POST_INPUT, {
      env: ENABLED_ENV,
      fetchImpl,
    });
    expect(result.status).toBe(502);
    expect(result.body.ok).toBe(false);
    expect(String(result.body.error)).toContain("500");
    expect(JSON.stringify(result.body)).not.toContain(TOKEN);
    expect(JSON.stringify(result.body)).not.toContain("Authorization");
  });

  it("maps a non-2xx POST response to 502 without leaking the token", async () => {
    const { fetchImpl, calls } = mockFetch((_call, index) => {
      if (index === 0) {
        return jsonResponse({ login: BOT_LOGIN });
      }
      if (index === 1) {
        return jsonResponse([]);
      }
      return new Response(
        JSON.stringify({ message: `forbidden ${TOKEN}` }),
        { status: 403 }
      );
    });
    const result = await handleCommentRequest(POST_INPUT, {
      env: ENABLED_ENV,
      fetchImpl,
    });
    expect(result.status).toBe(502);
    expect(String(result.body.error)).toContain("403");
    expect(calls).toHaveLength(3);
    expect(JSON.stringify(result.body)).not.toContain(TOKEN);
  });

  it("sanitizes tokens from network error messages", async () => {
    const fetchImpl: typeof fetch = async () => {
      throw new Error(`connect failed with Bearer ${TOKEN}`);
    };
    const result = await handleCommentRequest(POST_INPUT, {
      env: ENABLED_ENV,
      fetchImpl,
    });
    expect(result.status).toBe(502);
    expect(result.body.ok).toBe(false);
    const serialized = JSON.stringify(result.body);
    expect(serialized).not.toContain(TOKEN);
    expect(serialized).toContain("[REDACTED]");
  });

  it("returns 504 when the GitHub request times out", async () => {
    // Root tsconfig targets ES2023, so Promise.withResolvers is not typed here.
    const fetchImpl: typeof fetch = (_input, init) =>
      new Promise<Response>((_resolve, reject) => {
        const abort = () => {
          const error = new Error("aborted");
          error.name = "AbortError";
          reject(error);
        };
        const signal = init?.signal;
        if (signal?.aborted) {
          abort();
        } else {
          signal?.addEventListener("abort", abort, { once: true });
        }
      });
    const result = await handleCommentRequest(POST_INPUT, {
      env: ENABLED_ENV,
      fetchImpl,
      timeoutMs: 10,
    });
    expect(result.status).toBe(504);
    expect(result.body.ok).toBe(false);
    expect(JSON.stringify(result.body)).not.toContain(TOKEN);
  });

  it("returns 504 when the response body stalls past the timeout", async () => {
    const { fetchImpl } = mockFetch((call) => {
      const signal = call.init.signal;
      const stream = new ReadableStream<Uint8Array>({
        start(controller) {
          signal?.addEventListener(
            "abort",
            () => controller.error(new Error("body aborted")),
            { once: true }
          );
        },
      });
      return new Response(stream, {
        status: 200,
        headers: { "Content-Type": "application/json" },
      });
    });
    const result = await handleCommentRequest(POST_INPUT, {
      env: ENABLED_ENV,
      fetchImpl,
      timeoutMs: 10,
    });
    expect(result.status).toBe(504);
    expect(result.body).toEqual({
      ok: false,
      error: "GitHub request timed out",
    });
  });

  it("rejects a concurrent post for the same report with 409 and releases the guard", async () => {
    const firstGate: { release?: (response: Response) => void } = {};
    const firstCalls: FetchCall[] = [];
    const firstFetch: typeof fetch = (input, init) => {
      firstCalls.push({ url: String(input), init: init ?? {} });
      return new Promise<Response>((resolve) => {
        firstGate.release = resolve;
      });
    };
    const firstPromise = handleCommentRequest(POST_INPUT, {
      env: ENABLED_ENV,
      fetchImpl: firstFetch,
    });
    const secondCalls: FetchCall[] = [];
    const second = await handleCommentRequest(POST_INPUT, {
      env: ENABLED_ENV,
      fetchImpl: neverCalledFetch(secondCalls),
    });
    expect(second.status).toBe(409);
    expect(second.body.ok).toBe(false);
    expect(secondCalls).toHaveLength(0);

    const releaseFirst = firstGate.release;
    if (!releaseFirst) {
      throw new Error("first fetch did not start");
    }
    releaseFirst(new Response("{}", { status: 500 }));
    const first = await firstPromise;
    expect(first.status).toBe(502);
    expect(firstCalls).toHaveLength(1);

    const { fetchImpl, calls } = standardSuccessFetch(
      "https://github.com/octocat/hello-world/pull/42#issuecomment-99"
    );
    const third = await handleCommentRequest(POST_INPUT, {
      env: ENABLED_ENV,
      fetchImpl,
    });
    expect(third.status).toBe(201);
    expect(calls).toHaveLength(3);
  });
});

describe("POST /api/comment route", () => {
  const previewBody = JSON.stringify({
    mode: "preview",
    report: SAMPLE_REPORT,
  });

  function makeRequest(
    body: string,
    options: {
      url?: string;
      headers?: Record<string, string>;
    } = {}
  ): Request {
    return new Request(options.url ?? "http://localhost:3000/api/comment", {
      method: "POST",
      headers: options.headers ?? { "content-type": "application/json" },
      body,
    });
  }

  it("rejects missing or non-JSON Content-Type with 415", async () => {
    const missing = await POST(
      makeRequest(previewBody, { headers: { "x-test": "1" } })
    );
    expect(missing.status).toBe(415);
    const textPlain = await POST(
      makeRequest(previewBody, { headers: { "content-type": "text/plain" } })
    );
    expect(textPlain.status).toBe(415);
    const form = await POST(
      makeRequest(previewBody, {
        headers: { "content-type": "application/x-www-form-urlencoded" },
      })
    );
    expect(form.status).toBe(415);
  });

  it("accepts application/json with parameters case-insensitively", async () => {
    const response = await POST(
      makeRequest(previewBody, {
        headers: { "content-type": "Application/JSON; charset=utf-8" },
      })
    );
    expect(response.status).toBe(200);
    const body = (await response.json()) as Record<string, unknown>;
    expect(body.ok).toBe(true);
    expect(body.dryRun).toBe(true);
  });

  it("rejects malformed JSON with 400", async () => {
    const response = await POST(makeRequest("{ not json"));
    expect(response.status).toBe(400);
  });

  it("rejects cross-origin Origin headers with 403", async () => {
    const response = await POST(
      makeRequest(previewBody, {
        headers: {
          "content-type": "application/json",
          origin: "https://evil.example",
        },
      })
    );
    expect(response.status).toBe(403);
  });

  it("rejects Sec-Fetch-Site: cross-site with 403", async () => {
    const response = await POST(
      makeRequest(previewBody, {
        headers: {
          "content-type": "application/json",
          "sec-fetch-site": "cross-site",
        },
      })
    );
    expect(response.status).toBe(403);
  });

  it("allows same-origin requests", async () => {
    const response = await POST(
      makeRequest(previewBody, {
        headers: {
          "content-type": "application/json",
          origin: "http://localhost:3000",
          "sec-fetch-site": "same-origin",
        },
      })
    );
    expect(response.status).toBe(200);
  });

  it("rejects oversized bodies with 413", async () => {
    const huge = JSON.stringify({
      mode: "preview",
      report: SAMPLE_REPORT,
      padding: "x".repeat(300 * 1024),
    });
    const response = await POST(makeRequest(huge));
    expect(response.status).toBe(413);
  });

  it("rejects remote Host posts with a valid approval token when enabled", async () => {
    vi.stubEnv("PROOFPR_ALLOW_COMMENTS", "1");
    vi.stubEnv("PROOFPR_GITHUB_TOKEN", TOKEN);
    vi.stubEnv("PROOFPR_APPROVAL_TOKEN", APPROVAL_TOKEN);
    const fetchSpy = vi.fn();
    vi.stubGlobal("fetch", fetchSpy);
    const response = await POST(
      makeRequest(JSON.stringify(POST_INPUT), {
        url: "http://evil.example/api/comment",
        headers: {
          "content-type": "application/json",
          "x-proofpr-approval": APPROVAL_TOKEN,
        },
      })
    );
    expect(response.status).toBe(403);
    expect(String(((await response.json()) as Record<string, unknown>).error)).toContain(
      "Remote"
    );
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("rejects a post with no approval token even with a spoofed local Host", async () => {
    vi.stubEnv("PROOFPR_ALLOW_COMMENTS", "1");
    vi.stubEnv("PROOFPR_GITHUB_TOKEN", TOKEN);
    vi.stubEnv("PROOFPR_APPROVAL_TOKEN", APPROVAL_TOKEN);
    const fetchSpy = vi.fn();
    vi.stubGlobal("fetch", fetchSpy);
    const response = await POST(
      makeRequest(JSON.stringify(POST_INPUT), {
        url: "http://localhost:3000/api/comment",
        headers: { "content-type": "application/json" },
      })
    );
    expect(response.status).toBe(403);
    const serialized = JSON.stringify(await response.json());
    expect(serialized).not.toContain(APPROVAL_TOKEN);
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("rejects a post with an invalid approval token even with a local Host", async () => {
    vi.stubEnv("PROOFPR_ALLOW_COMMENTS", "1");
    vi.stubEnv("PROOFPR_GITHUB_TOKEN", TOKEN);
    vi.stubEnv("PROOFPR_APPROVAL_TOKEN", APPROVAL_TOKEN);
    const fetchSpy = vi.fn();
    vi.stubGlobal("fetch", fetchSpy);
    const response = await POST(
      makeRequest(JSON.stringify(POST_INPUT), {
        url: "http://localhost:3000/api/comment",
        headers: {
          "content-type": "application/json",
          "x-proofpr-approval": "wrong-token",
        },
      })
    );
    expect(response.status).toBe(403);
    const serialized = JSON.stringify(await response.json());
    expect(serialized).not.toContain(APPROVAL_TOKEN);
    expect(serialized).not.toContain("wrong-token");
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("rejects a post when no approval token is configured on the server", async () => {
    vi.stubEnv("PROOFPR_ALLOW_COMMENTS", "1");
    vi.stubEnv("PROOFPR_GITHUB_TOKEN", TOKEN);
    vi.stubEnv("PROOFPR_APPROVAL_TOKEN", "");
    const fetchSpy = vi.fn();
    vi.stubGlobal("fetch", fetchSpy);
    const response = await POST(
      makeRequest(JSON.stringify(POST_INPUT), {
        url: "http://localhost:3000/api/comment",
        headers: {
          "content-type": "application/json",
          "x-proofpr-approval": "anything",
        },
      })
    );
    expect(response.status).toBe(403);
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("allows local Host posts with the correct approval token when enabled", async () => {
    vi.stubEnv("PROOFPR_ALLOW_COMMENTS", "1");
    vi.stubEnv("PROOFPR_GITHUB_TOKEN", TOKEN);
    vi.stubEnv("PROOFPR_APPROVAL_TOKEN", APPROVAL_TOKEN);
    const { fetchImpl, calls } = standardSuccessFetch(
      "https://github.com/octocat/hello-world/pull/42#issuecomment-99"
    );
    vi.stubGlobal("fetch", fetchImpl);
    const response = await POST(
      makeRequest(JSON.stringify(POST_INPUT), {
        url: "http://localhost:3000/api/comment",
        headers: {
          "content-type": "application/json",
          origin: "http://localhost:3000",
          "sec-fetch-site": "same-origin",
          "x-proofpr-approval": APPROVAL_TOKEN,
        },
      })
    );
    expect(response.status).toBe(201);
    const body = (await response.json()) as Record<string, unknown>;
    expect(body.ok).toBe(true);
    expect(body.dryRun).toBe(false);
    expect(body.commentId).toBe(99);
    expect(calls).toHaveLength(3);
  });

  it("keeps preview allowed from a remote Host even when posting is enabled", async () => {
    vi.stubEnv("PROOFPR_ALLOW_COMMENTS", "1");
    vi.stubEnv("PROOFPR_GITHUB_TOKEN", TOKEN);
    vi.stubEnv("PROOFPR_APPROVAL_TOKEN", APPROVAL_TOKEN);
    const fetchSpy = vi.fn();
    vi.stubGlobal("fetch", fetchSpy);
    const response = await POST(
      makeRequest(previewBody, { url: "http://evil.example/api/comment" })
    );
    expect(response.status).toBe(200);
    const body = (await response.json()) as Record<string, unknown>;
    expect(body.dryRun).toBe(true);
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("allows remote Host posts only with the correct approval token and PROOFPR_ALLOW_REMOTE_COMMENTS=1", async () => {
    vi.stubEnv("PROOFPR_ALLOW_COMMENTS", "1");
    vi.stubEnv("PROOFPR_GITHUB_TOKEN", TOKEN);
    vi.stubEnv("PROOFPR_APPROVAL_TOKEN", APPROVAL_TOKEN);
    vi.stubEnv("PROOFPR_ALLOW_REMOTE_COMMENTS", "1");
    const { fetchImpl, calls } = standardSuccessFetch(
      "https://github.com/octocat/hello-world/pull/42#issuecomment-99"
    );
    vi.stubGlobal("fetch", fetchImpl);
    const response = await POST(
      makeRequest(JSON.stringify(POST_INPUT), {
        url: "http://proofpr.example/api/comment",
        headers: {
          "content-type": "application/json",
          "x-proofpr-approval": APPROVAL_TOKEN,
        },
      })
    );
    expect(response.status).toBe(201);
    expect(calls).toHaveLength(3);
  });
});
