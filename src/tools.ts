import { z } from "zod";
import {
  findTsSymbolOnAddedLines,
  supportsAstSymbolSearch,
} from "./ast.js";
import {
  isDocPath,
  isSourcePath,
  isTestPath,
  type ChangedFile,
} from "./diff.js";
import type { RunJournal } from "./journal.js";
import { assertSafeRepoPath, splitFileLines } from "./paths.js";

export const ALLOWED_TOOL_NAMES = [
  "get_pr",
  "list_changed_files",
  "read_file",
  "search_symbol",
  "find_doc_mentions",
  "check_path",
  "read_ci_summary",
] as const;

export type AllowedToolName = (typeof ALLOWED_TOOL_NAMES)[number];

export interface PrMeta {
  title: string;
  body: string;
  baseSha: string;
  headSha: string;
  prUrl?: string;
}

export interface SymbolMatch {
  path: string;
  line: number;
  content: string;
  commitSha: string;
  via: "ast" | "text";
}

export interface PathCheck {
  path: string;
  exists: boolean;
  isTest: boolean;
  isDoc: boolean;
  isSource: boolean;
}

export interface RepositoryBackend {
  getPr(): PrMeta;
  getChangedFiles(): ChangedFile[];
  readFile(path: string): string;
  fileExists(path: string): boolean;
  readCiSummary(): string | null;
}

export class ToolAccessError extends Error {
  constructor(public readonly toolName: string) {
    super(`tool not allowed: ${toolName}`);
    this.name = "ToolAccessError";
  }
}

export class ToolExecutionError extends Error {
  constructor(
    public readonly toolName: string,
    message: string
  ) {
    super(message);
    this.name = "ToolExecutionError";
  }
}

const MAX_DETAIL_LENGTH = 120;

function clip(value: string): string {
  return value.length > MAX_DETAIL_LENGTH
    ? `${value.slice(0, MAX_DETAIL_LENGTH)}…`
    : value;
}

export interface ReadOnlyToolsOptions {
  maxChangedFiles?: number;
  maxSearchResults?: number;
}

/**
 * The only read surface available to the checker.
 *
 * There is deliberately no generic `invoke` path that can reach a shell or
 * write operation: unknown names are denied and recorded before anything
 * executes. Checks call the typed methods directly; `invoke` exists for
 * explicit tool-boundary tests and future model-driven use.
 */
export class ReadOnlyTools {
  private readonly prInfo: PrMeta;
  private cachedChangedFiles: ChangedFile[] | null = null;
  private readonly maxChangedFiles: number;
  private readonly maxSearchResults: number;

  constructor(
    private readonly backend: RepositoryBackend,
    private readonly journal: RunJournal,
    options: ReadOnlyToolsOptions = {}
  ) {
    this.prInfo = backend.getPr();
    this.maxChangedFiles = options.maxChangedFiles ?? 500;
    this.maxSearchResults = options.maxSearchResults ?? 20;
  }

  get journalRef(): RunJournal {
    return this.journal;
  }

  getPr(): PrMeta {
    this.journal.tool("get_pr", `${this.prInfo.baseSha}..${this.prInfo.headSha}`);
    return this.prInfo;
  }

  listChangedFiles(): ChangedFile[] {
    if (this.cachedChangedFiles === null) {
      const all = this.backend.getChangedFiles();
      if (all.length > this.maxChangedFiles) {
        this.journal.warn(
          `changed_files_truncated:${all.length}->${this.maxChangedFiles}`
        );
      }
      this.cachedChangedFiles = all.slice(0, this.maxChangedFiles);
    }
    this.journal.tool("list_changed_files", `count=${this.cachedChangedFiles.length}`);
    return this.cachedChangedFiles;
  }

  private changedFilesForSearch(): ChangedFile[] {
    if (!this.cachedChangedFiles) {
      this.listChangedFiles();
    }
    return this.cachedChangedFiles ?? [];
  }

  readFile(path: string): string {
    assertSafeRepoPath(path);
    this.journal.tool("read_file", path);
    try {
      return this.backend.readFile(path);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      throw new ToolExecutionError("read_file", message);
    }
  }

  checkPath(path: string): PathCheck {
    assertSafeRepoPath(path);
    this.journal.tool("check_path", path);
    let exists = false;
    try {
      exists = this.backend.fileExists(path);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      throw new ToolExecutionError("check_path", message);
    }
    return {
      path,
      exists,
      isTest: isTestPath(path),
      isDoc: isDocPath(path),
      isSource: isSourcePath(path),
    };
  }

  searchSymbol(symbol: string): SymbolMatch[] {
    const query = symbol.trim();
    if (!query || query.length > 120) {
      throw new ToolExecutionError("search_symbol", "symbol must be 1..120 chars");
    }

    const astMatches: SymbolMatch[] = [];
    for (const file of this.changedFilesForSearch()) {
      if (!supportsAstSymbolSearch(file.path) || file.addedLines.length === 0) {
        continue;
      }
      let content: string;
      try {
        assertSafeRepoPath(file.path);
        content = this.backend.readFile(file.path);
      } catch {
        continue;
      }
      const addedLineNumbers = new Set(file.addedLines.map((line) => line.line));
      const contentLines = splitFileLines(content);
      for (const found of findTsSymbolOnAddedLines(
        file.path,
        content,
        addedLineNumbers,
        query
      )) {
        astMatches.push({
          path: file.path,
          line: found.line,
          content:
            contentLines[found.line - 1] ??
            file.addedLines.find((line) => line.line === found.line)?.content ??
            found.name,
          commitSha: this.prInfo.headSha,
          via: "ast",
        });
        if (astMatches.length >= this.maxSearchResults) {
          this.journal.tool(
            "search_symbol",
            `${clip(query)} matches=${astMatches.length}+truncated (ast)`
          );
          return astMatches;
        }
      }
    }
    if (astMatches.length > 0) {
      this.journal.tool(
        "search_symbol",
        `${clip(query)} matches=${astMatches.length} (ast)`
      );
      return astMatches;
    }

    const matches: SymbolMatch[] = [];
    for (const file of this.changedFilesForSearch()) {
      for (const added of file.addedLines) {
        if (added.content.includes(query)) {
          matches.push({
            path: file.path,
            line: added.line,
            content: added.content,
            commitSha: this.prInfo.headSha,
            via: "text",
          });
          if (matches.length >= this.maxSearchResults) {
            this.journal.tool(
              "search_symbol",
              `${clip(query)} matches=${matches.length}+truncated (text)`
            );
            return matches;
          }
        }
      }
    }
    this.journal.tool("search_symbol", `${clip(query)} matches=${matches.length} (text)`);
    return matches;
  }

  findDocMentions(term: string): SymbolMatch[] {
    const query = term.trim();
    if (!query || query.length > 120) {
      throw new ToolExecutionError("find_doc_mentions", "term must be 1..120 chars");
    }
    const matches: SymbolMatch[] = [];
    for (const file of this.changedFilesForSearch()) {
      if (!isDocPath(file.path)) {
        continue;
      }
      for (const added of file.addedLines) {
        if (added.content.includes(query)) {
          matches.push({
            path: file.path,
            line: added.line,
            content: added.content,
            commitSha: this.prInfo.headSha,
            via: "text",
          });
          if (matches.length >= this.maxSearchResults) {
            this.journal.tool(
              "find_doc_mentions",
              `${clip(query)} matches=${matches.length}+truncated`
            );
            return matches;
          }
        }
      }
    }
    this.journal.tool("find_doc_mentions", `${clip(query)} matches=${matches.length}`);
    return matches;
  }

  readCiSummary(): string | null {
    this.journal.tool("read_ci_summary");
    return this.backend.readCiSummary();
  }

  /**
   * Validated dispatch for explicit tool-boundary tests. Only names in
   * ALLOWED_TOOL_NAMES can be dispatched; anything else is denied and logged.
   */
  invoke(name: string, args: unknown): unknown {
    if (!(ALLOWED_TOOL_NAMES as readonly string[]).includes(name)) {
      this.journal.error("tool_denied", name);
      throw new ToolAccessError(name);
    }

    switch (name as AllowedToolName) {
      case "get_pr":
        return this.getPr();
      case "list_changed_files":
        return this.listChangedFiles();
      case "read_file": {
        const parsed = z.object({ path: z.string().min(1) }).safeParse(args);
        if (!parsed.success) {
          throw new ToolExecutionError("read_file", "path is required");
        }
        return this.readFile(parsed.data.path);
      }
      case "search_symbol": {
        const parsed = z
          .object({ symbol: z.string().min(1).max(120) })
          .safeParse(args);
        if (!parsed.success) {
          throw new ToolExecutionError("search_symbol", "symbol is required");
        }
        return this.searchSymbol(parsed.data.symbol);
      }
      case "find_doc_mentions": {
        const parsed = z.object({ term: z.string().min(1).max(120) }).safeParse(args);
        if (!parsed.success) {
          throw new ToolExecutionError("find_doc_mentions", "term is required");
        }
        return this.findDocMentions(parsed.data.term);
      }
      case "check_path": {
        const parsed = z.object({ path: z.string().min(1) }).safeParse(args);
        if (!parsed.success) {
          throw new ToolExecutionError("check_path", "path is required");
        }
        return this.checkPath(parsed.data.path);
      }
      case "read_ci_summary":
        return this.readCiSummary();
    }
  }
}
