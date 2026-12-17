import { createHash, timingSafeEqual } from "node:crypto";
import { handleCommentRequest } from "../../../lib/comment-service";
import { isLocalHost } from "../../../lib/request-guards";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const MAX_BODY_BYTES = 256 * 1024;

function jsonError(status: number, error: string): Response {
  return Response.json({ ok: false, error }, { status });
}

function approvalTokensMatch(provided: string, expected: string): boolean {
  const providedDigest = createHash("sha256").update(provided, "utf8").digest();
  const expectedDigest = createHash("sha256").update(expected, "utf8").digest();
  return timingSafeEqual(providedDigest, expectedDigest);
}

async function readLimitedText(
  request: Request,
  maxBytes: number
): Promise<{ ok: true; text: string } | { ok: false }> {
  const contentLength = request.headers.get("content-length");
  if (contentLength !== null) {
    const declared = Number(contentLength);
    if (Number.isFinite(declared) && declared > maxBytes) {
      return { ok: false };
    }
  }
  if (!request.body) {
    return { ok: true, text: "" };
  }
  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) {
        break;
      }
      if (value) {
        total += value.byteLength;
        if (total > maxBytes) {
          await reader.cancel().catch(() => undefined);
          return { ok: false };
        }
        chunks.push(value);
      }
    }
  } finally {
    reader.releaseLock();
  }
  const combined = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    combined.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return { ok: true, text: new TextDecoder().decode(combined) };
}

export async function POST(request: Request): Promise<Response> {
  const contentType = (request.headers.get("content-type") ?? "")
    .trim()
    .toLowerCase();
  if (!contentType.startsWith("application/json")) {
    return jsonError(415, "Content-Type must be application/json.");
  }

  let requestUrl: URL;
  try {
    requestUrl = new URL(request.url);
  } catch {
    return jsonError(400, "Invalid request URL.");
  }

  const origin = request.headers.get("origin");
  if (origin !== null) {
    const hostHeader = request.headers.get("host");
    const expectedOrigin = hostHeader
      ? `${requestUrl.protocol}//${hostHeader}`
      : requestUrl.origin;
    let originMatches = false;
    try {
      originMatches = new URL(origin).origin === expectedOrigin;
    } catch {
      originMatches = false;
    }
    if (!originMatches) {
      return jsonError(403, "Cross-origin requests are not allowed.");
    }
  }

  if ((request.headers.get("sec-fetch-site") ?? "").toLowerCase() === "cross-site") {
    return jsonError(403, "Cross-site requests are not allowed.");
  }

  let bodyResult: { ok: true; text: string } | { ok: false };
  try {
    bodyResult = await readLimitedText(request, MAX_BODY_BYTES);
  } catch {
    return jsonError(400, "Could not read request body.");
  }
  if (!bodyResult.ok) {
    return jsonError(413, "Request body is too large.");
  }

  let body: unknown;
  try {
    body = JSON.parse(bodyResult.text);
  } catch {
    return jsonError(400, "Invalid JSON body.");
  }

  const postingEnabled =
    process.env.PROOFPR_ALLOW_COMMENTS === "1" &&
    (process.env.PROOFPR_GITHUB_TOKEN ?? "").trim().length > 0;
  const isPostRequest =
    typeof body === "object" &&
    body !== null &&
    "mode" in body &&
    body.mode === "post";
  if (isPostRequest && postingEnabled) {
    const expectedToken = process.env.PROOFPR_APPROVAL_TOKEN ?? "";
    const providedToken = request.headers.get("x-proofpr-approval") ?? "";
    if (
      expectedToken.trim().length === 0 ||
      !approvalTokensMatch(providedToken, expectedToken)
    ) {
      return jsonError(403, "Approval token is missing or invalid.");
    }
    if (process.env.PROOFPR_ALLOW_REMOTE_COMMENTS !== "1") {
      const host = request.headers.get("host") ?? requestUrl.host;
      if (!isLocalHost(host)) {
        return jsonError(
          403,
          "Remote comment posting is disabled. Set PROOFPR_ALLOW_REMOTE_COMMENTS=1 to allow it."
        );
      }
    }
  }

  const result = await handleCommentRequest(body);
  return Response.json(result.body, { status: result.status });
}
