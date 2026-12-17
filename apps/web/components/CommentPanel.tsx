"use client";

import { useState } from "react";
import type { ReviewReport } from "../lib/report-schema";
import { isValidRepo } from "../lib/request-guards";

const PR_NUMBER_PATTERN = /^[1-9]\d*$/;

interface ApiResult {
  status: number;
  body: Record<string, unknown>;
}

export function CommentPanel({ report }: { report: ReviewReport }) {
  const [repo, setRepo] = useState("");
  const [prNumber, setPrNumber] = useState("");
  const [approvalToken, setApprovalToken] = useState("");
  const [approved, setApproved] = useState(false);
  const [busy, setBusy] = useState<"preview" | "post" | null>(null);
  const [result, setResult] = useState<ApiResult | null>(null);
  const [clientError, setClientError] = useState<string | null>(null);

  const trimmedRepo = repo.trim();
  const trimmedPr = prNumber.trim();
  const repoValid = isValidRepo(trimmedRepo);
  const prNumberValid = PR_NUMBER_PATTERN.test(trimmedPr);
  const inputsValid = repoValid && prNumberValid;
  const canPost = approved && inputsValid && busy === null;

  async function submit(mode: "preview" | "post") {
    setClientError(null);
    setResult(null);
    setBusy(mode);
    try {
      const payload =
        mode === "preview"
          ? { mode, report }
          : {
              mode,
              report,
              repo: trimmedRepo,
              prNumber: Number(trimmedPr),
              approved: true,
            };
      const headers: Record<string, string> = {
        "Content-Type": "application/json",
      };
      if (mode === "post" && approvalToken.length > 0) {
        headers["x-proofpr-approval"] = approvalToken;
      }
      const response = await fetch("/api/comment", {
        method: "POST",
        headers,
        body: JSON.stringify(payload),
      });
      let body: Record<string, unknown>;
      try {
        const json: unknown = await response.json();
        if (json && typeof json === "object" && !Array.isArray(json)) {
          body = Object.fromEntries(Object.entries(json));
        } else {
          body = { ok: false, error: `Unexpected response (HTTP ${response.status})` };
        }
      } catch {
        body = { ok: false, error: `Unexpected response (HTTP ${response.status})` };
      }
      setResult({ status: response.status, body });
    } catch (error) {
      setClientError(
        error instanceof Error ? error.message : "Comment request failed."
      );
    } finally {
      setBusy(null);
    }
  }

  const rawPreview = result?.body.preview;
  const preview = typeof rawPreview === "string" ? rawPreview : null;
  const rawError = result?.body.error;
  const resultError = typeof rawError === "string" ? rawError : null;
  const rawUrl = result?.body.url;
  const resultUrl = typeof rawUrl === "string" ? rawUrl : null;
  const alreadyPosted = result?.body.alreadyPosted === true;
  const dryRun = result?.body.dryRun === true;

  return (
    <section className="panel" aria-labelledby="comment-heading">
      <h2 id="comment-heading">Post PR comment</h2>
      <p className="muted">
        Nothing is posted until you approve. Real posting only runs when the
        server is configured with <code>PROOFPR_ALLOW_COMMENTS=1</code>, a
        GitHub token (<code>PROOFPR_GITHUB_TOKEN</code>), and
        <code> PROOFPR_APPROVAL_TOKEN</code>; otherwise the server returns a
        dry-run preview. Remote hosts also need
        <code> PROOFPR_ALLOW_REMOTE_COMMENTS=1</code>.
      </p>
      <div className="form-grid">
        <div className="field">
          <label htmlFor="comment-repo">Repository (owner/name)</label>
          <input
            id="comment-repo"
            type="text"
            value={repo}
            onChange={(event) => setRepo(event.target.value)}
            placeholder="octocat/hello-world"
            autoComplete="off"
            spellCheck={false}
            aria-invalid={trimmedRepo.length > 0 && !repoValid}
          />
          {trimmedRepo.length > 0 && !repoValid ? (
            <p className="field-error">Use owner/name form, without a URL.</p>
          ) : null}
        </div>
        <div className="field">
          <label htmlFor="comment-pr">PR number</label>
          <input
            id="comment-pr"
            type="text"
            inputMode="numeric"
            value={prNumber}
            onChange={(event) => setPrNumber(event.target.value)}
            placeholder="42"
            autoComplete="off"
            aria-invalid={trimmedPr.length > 0 && !prNumberValid}
          />
          {trimmedPr.length > 0 && !prNumberValid ? (
            <p className="field-error">Enter a positive whole number.</p>
          ) : null}
        </div>
      </div>
      <div className="field">
        <label htmlFor="comment-approval-token">Server approval token</label>
        <input
          id="comment-approval-token"
          type="password"
          value={approvalToken}
          onChange={(event) => setApprovalToken(event.target.value)}
          placeholder="Required when the server enables posting"
          autoComplete="off"
          spellCheck={false}
          aria-describedby="comment-approval-token-hint"
        />
        <p id="comment-approval-token-hint" className="field-hint">
          Kept only in this form and sent as the{" "}
          <code>x-proofpr-approval</code> header on post requests. It is never
          stored, put in the URL or body, or sent with previews.
        </p>
      </div>
      <label className="checkbox-field">
        <input
          type="checkbox"
          checked={approved}
          onChange={(event) => setApproved(event.target.checked)}
        />
        <span>I have reviewed the report and approve posting this comment</span>
      </label>
      <div className="button-row">
        <button
          type="button"
          className="button secondary"
          onClick={() => void submit("preview")}
          disabled={busy !== null}
        >
          {busy === "preview" ? "Building preview…" : "Preview comment"}
        </button>
        <button
          type="button"
          className="button primary"
          onClick={() => void submit("post")}
          disabled={!canPost}
        >
          {busy === "post" ? "Posting…" : "Approve & post"}
        </button>
      </div>

      {clientError ? (
        <p className="result-error" role="alert">
          {clientError}
        </p>
      ) : null}
      {result && resultError ? (
        <p className="result-error" role="alert">
          Error (HTTP {result.status}): {resultError}
        </p>
      ) : null}
      {result && !resultError ? (
        <div className="result-box" aria-live="polite">
          {alreadyPosted ? <p>This exact report was already posted.</p> : null}
          {!alreadyPosted && dryRun ? (
            <p>Dry run only — nothing was posted.</p>
          ) : null}
          {resultUrl ? (
            <p>
              Comment URL:{" "}
              {resultUrl.startsWith("https://") ? (
                <a href={resultUrl} target="_blank" rel="noreferrer">
                  {resultUrl}
                </a>
              ) : (
                <code>{resultUrl}</code>
              )}
            </p>
          ) : null}
          {preview ? (
            <>
              <h3>Comment preview</h3>
              <pre className="markdown-preview">{preview}</pre>
            </>
          ) : null}
        </div>
      ) : null}
    </section>
  );
}
