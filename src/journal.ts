import type { TraceEvent } from "./schema.js";

const MAX_DETAIL_LENGTH = 240;

function clip(value: string): string {
  return value.length > MAX_DETAIL_LENGTH
    ? `${value.slice(0, MAX_DETAIL_LENGTH)}…`
    : value;
}

/**
 * The run journal is the single place where state-machine nodes, tool calls,
 * model calls and warnings are recorded. It intentionally contains no
 * timestamps so offline tests and reports stay deterministic.
 */
export class RunJournal {
  private readonly events: TraceEvent[] = [];
  private readonly warnings: string[] = [];

  add(event: TraceEvent): void {
    const next: TraceEvent = {
      type: event.type,
      name: event.name,
    };
    if (event.detail) {
      next.detail = clip(event.detail);
    }
    this.events.push(next);
  }

  node(name: string): void {
    this.add({ type: "node", name });
  }

  tool(name: string, detail?: string): void {
    this.add({ type: "tool", name, detail });
  }

  model(name: string, detail?: string): void {
    this.add({ type: "model", name, detail });
  }

  error(name: string, detail?: string): void {
    this.add({ type: "error", name, detail });
  }

  warn(message: string): void {
    this.warnings.push(message);
    this.add({ type: "warning", name: "warning", detail: message });
  }

  snapshotEvents(): TraceEvent[] {
    return [...this.events];
  }

  snapshotWarnings(): string[] {
    return [...this.warnings];
  }
}
