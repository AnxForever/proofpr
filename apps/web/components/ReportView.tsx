"use client";

import { useEffect, useRef, useState } from "react";
import type {
  Claim,
  ClaimStatus,
  EvidenceRef,
  ReviewReport,
} from "../lib/report-schema";

const STATUS_CLASS: Record<ClaimStatus, string> = {
  supported: "badge badge-supported",
  contradicted: "badge badge-contradicted",
  insufficient_evidence: "badge badge-insufficient",
};

function evidenceLocation(evidence: EvidenceRef): string {
  return evidence.lineEnd > evidence.lineStart
    ? `${evidence.path}:${evidence.lineStart}-${evidence.lineEnd}`
    : `${evidence.path}:${evidence.lineStart}`;
}

function EvidenceDialog({
  evidence,
  onClose,
}: {
  evidence: EvidenceRef | null;
  onClose: () => void;
}) {
  const ref = useRef<HTMLDialogElement>(null);

  useEffect(() => {
    const dialog = ref.current;
    if (!dialog) {
      return;
    }
    if (evidence && !dialog.open) {
      dialog.showModal();
    } else if (!evidence && dialog.open) {
      dialog.close();
    }
  }, [evidence]);

  return (
    <dialog
      ref={ref}
      className="evidence-dialog"
      aria-labelledby="evidence-dialog-title"
      onClose={onClose}
      onClick={(event) => {
        if (event.target === ref.current) {
          onClose();
        }
      }}
    >
      {evidence ? (
        <div className="dialog-body">
          <div className="dialog-header">
            <h2 id="evidence-dialog-title">Evidence</h2>
            <button type="button" className="button secondary" onClick={onClose}>
              Close
            </button>
          </div>
          <dl className="evidence-details">
            <dt>Location</dt>
            <dd>
              <code>{evidenceLocation(evidence)}</code>
            </dd>
            <dt>Commit</dt>
            <dd>
              <code>{evidence.commitSha}</code>
            </dd>
            <dt>Quote</dt>
            <dd>
              <pre className="quote-block">{evidence.quote}</pre>
            </dd>
          </dl>
        </div>
      ) : null}
    </dialog>
  );
}

function ClaimCard({
  claim,
  index,
  onShowEvidence,
}: {
  claim: Claim;
  index: number;
  onShowEvidence: (evidence: EvidenceRef) => void;
}) {
  return (
    <article className="claim-card" aria-labelledby={`claim-title-${index}`}>
      <header className="claim-header">
        <h3 id={`claim-title-${index}`}>Claim {index + 1}</h3>
        <div className="badge-row">
          <span className={STATUS_CLASS[claim.status]}>
            {claim.status.replace(/_/g, " ")}
          </span>
          <span className="badge badge-kind">{claim.kind}</span>
          <span className="badge badge-confidence">
            confidence: {claim.confidence}
          </span>
        </div>
      </header>
      <blockquote className="claim-quote">{claim.quote}</blockquote>
      <p className="rationale">
        <strong>Rationale:</strong> {claim.rationale}
      </p>
      {claim.reason ? (
        <p className="reason">
          <strong>Reason:</strong> <code>{claim.reason.code}</code>
          {claim.reason.detail ? ` — ${claim.reason.detail}` : ""}
        </p>
      ) : null}
      {claim.evidence.length > 0 ? (
        <div className="evidence-list">
          <h4>Evidence</h4>
          <ul>
            {claim.evidence.map((evidence, evidenceIndex) => (
              <li key={`${evidence.path}-${evidence.lineStart}-${evidenceIndex}`}>
                <div className="evidence-row">
                  <code>{evidenceLocation(evidence)}</code>
                  <button
                    type="button"
                    className="button secondary"
                    aria-label={`View evidence for claim ${index + 1}: ${evidenceLocation(evidence)}`}
                    onClick={() => onShowEvidence(evidence)}
                  >
                    View evidence
                  </button>
                </div>
                <pre className="quote-block compact">{evidence.quote}</pre>
              </li>
            ))}
          </ul>
        </div>
      ) : (
        <p className="muted">No evidence references for this claim.</p>
      )}
    </article>
  );
}

export function ReportView({ report }: { report: ReviewReport }) {
  const [activeEvidence, setActiveEvidence] = useState<EvidenceRef | null>(
    null
  );
  const { summary, budget, input } = report;

  return (
    <div className="report-view">
      <section className="panel" aria-labelledby="report-heading">
        <h2 id="report-heading">Report</h2>
        <h3 className="report-title">{input.title || "(untitled PR)"}</h3>
        <p className="muted">
          ProofPR {report.generator.version} · revision{" "}
          <code>{input.baseSha.slice(0, 7)}</code> to{" "}
          <code>{input.headSha.slice(0, 7)}</code>
        </p>
        {report.warnings.length > 0 ? (
          <ul className="warning-list" aria-label="Report warnings">
            {report.warnings.map((warning, index) => (
              <li key={index}>{warning}</li>
            ))}
          </ul>
        ) : null}
      </section>

      <section className="panel" aria-labelledby="summary-heading">
        <h2 id="summary-heading">Summary</h2>
        <div className="summary-grid">
          <div className="summary-stat">
            <span className="stat-value">{summary.total}</span>
            <span className="stat-label">Total claims</span>
          </div>
          <div className="summary-stat stat-supported">
            <span className="stat-value">{summary.supported}</span>
            <span className="stat-label">Supported</span>
          </div>
          <div className="summary-stat stat-contradicted">
            <span className="stat-value">{summary.contradicted}</span>
            <span className="stat-label">Contradicted</span>
          </div>
          <div className="summary-stat stat-insufficient">
            <span className="stat-value">{summary.insufficient}</span>
            <span className="stat-label">Insufficient evidence</span>
          </div>
        </div>
      </section>

      <section className="panel" aria-labelledby="claims-heading">
        <h2 id="claims-heading">Claims</h2>
        {report.claims.length === 0 ? (
          <p className="muted">No claims were extracted from this PR.</p>
        ) : (
          <div className="claim-list">
            {report.claims.map((claim, index) => (
              <ClaimCard
                key={claim.id}
                claim={claim}
                index={index}
                onShowEvidence={setActiveEvidence}
              />
            ))}
          </div>
        )}
      </section>

      <section className="panel" aria-labelledby="budget-heading">
        <h2 id="budget-heading">Budget</h2>
        <dl className="budget-grid">
          <div>
            <dt>Model calls</dt>
            <dd>
              {budget.modelCalls} / {budget.maxModelCalls}
            </dd>
          </div>
          <div>
            <dt>Tokens</dt>
            <dd>
              {budget.tokensUsed} / {budget.maxTokens}
            </dd>
          </div>
          <div>
            <dt>Reflections</dt>
            <dd>
              {budget.reflectionCount} / {budget.maxReflections}
            </dd>
          </div>
          <div>
            <dt>Exhausted</dt>
            <dd>{budget.exhausted ? "yes" : "no"}</dd>
          </div>
        </dl>
      </section>

      <section className="panel">
        <details className="trace-details">
          <summary>Trace ({report.trace.length} events)</summary>
          {report.trace.length === 0 ? (
            <p className="muted">No trace events recorded.</p>
          ) : (
            <ol className="trace-list">
              {report.trace.map((event, index) => (
                <li key={index}>
                  <span className="badge badge-kind">{event.type}</span>{" "}
                  <code>{event.name}</code>
                  {event.detail ? (
                    <span className="muted"> — {event.detail}</span>
                  ) : null}
                </li>
              ))}
            </ol>
          )}
        </details>
      </section>

      <EvidenceDialog
        evidence={activeEvidence}
        onClose={() => setActiveEvidence(null)}
      />
    </div>
  );
}
