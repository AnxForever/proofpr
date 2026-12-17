"use client";

import { useMemo, useState } from "react";
import type { ChangeEvent } from "react";
import { CommentPanel } from "../components/CommentPanel";
import { ReportView } from "../components/ReportView";
import { reportKey } from "../lib/report-key";
import { parseReportJson } from "../lib/report-schema";
import { SAMPLE_REPORT } from "../lib/sample-report";

export default function Page() {
  const [reportText, setReportText] = useState("");
  const [fileError, setFileError] = useState<string | null>(null);

  const parsed = useMemo(
    () => (reportText.trim().length > 0 ? parseReportJson(reportText) : null),
    [reportText]
  );
  const currentReportKey = useMemo(
    () => (parsed && parsed.ok ? reportKey(parsed.report) : null),
    [parsed]
  );

  async function handleFile(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    if (!file) {
      return;
    }
    setFileError(null);
    try {
      setReportText(await file.text());
    } catch {
      setFileError("Could not read the selected file.");
    } finally {
      event.target.value = "";
    }
  }

  function loadSample() {
    setFileError(null);
    setReportText(JSON.stringify(SAMPLE_REPORT, null, 2));
  }

  return (
    <main className="page">
      <header className="page-header">
        <p className="eyebrow">ProofPR · sample/demo viewer</p>
        <h1>PR claim and evidence report</h1>
        <p className="muted">
          Paste a ProofPR JSON report (or load the sample) to review claims and
          their evidence before approving a PR comment. This page never handles
          GitHub tokens; they stay on the server.
        </p>
      </header>

      <section className="panel" aria-labelledby="input-heading">
        <h2 id="input-heading">Report input</h2>
        <div className="input-actions">
          <label className="button secondary file-button" htmlFor="report-file">
            Load JSON file
          </label>
          <input
            id="report-file"
            className="visually-hidden"
            type="file"
            accept=".json,application/json"
            onChange={(event) => void handleFile(event)}
          />
          <button type="button" className="button secondary" onClick={loadSample}>
            Load sample report
          </button>
        </div>
        <label htmlFor="report-json" className="field-label">
          Report JSON
        </label>
        <textarea
          id="report-json"
          className="json-input"
          value={reportText}
          onChange={(event) => setReportText(event.target.value)}
          placeholder='{"schemaVersion":"1", ...}'
          spellCheck={false}
          rows={10}
        />
        {fileError ? (
          <p className="result-error" role="alert">
            {fileError}
          </p>
        ) : null}
        {parsed && !parsed.ok ? (
          <p className="result-error" role="alert">
            {parsed.error}
          </p>
        ) : null}
        {!parsed ? (
          <p className="muted">
            Load the sample report to explore a supported, a contradicted, and
            an insufficient-evidence claim. The sample is demo data, not a
            benchmark.
          </p>
        ) : null}
      </section>

      {parsed && parsed.ok && currentReportKey ? (
        <>
          <ReportView key={`report-${currentReportKey}`} report={parsed.report} />
          <CommentPanel
            key={`comment-${currentReportKey}`}
            report={parsed.report}
          />
        </>
      ) : null}
    </main>
  );
}
