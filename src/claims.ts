import type { ClaimDraft, ClaimKind } from "./schema.js";
import type { PrMeta } from "./tools.js";

export const MAX_CLAIMS = 12;

const ACTION_TERMS =
  /\b(?:add|adds|added|implement|implements|implemented|introduce|introduces|introduced|expose|exposes|exposed|support|supports|supported|new|update|updates|updated|fix|fixes|fixed|refactor|refactors|refactored|rename|renames|renamed|create|creates|created|write|writes|written|remove|removes|removed|change|changes|changed|document|documents|documented)\b|新增|添加|增加|实现|支持|更新|修复|重构|重命名|创建|编写|完善|删除|移除/i;

const TEST_TERMS =
  /\b(?:tests?|unit\s+tests?|test\s+cases?|specs?)\b|测试|单测|单元测试/i;

const DOC_TERMS =
  /\b(?:docs?|documentation|readme|guides?|changelog|comments?)\b|文档|说明|指南|注释|变更日志/i;

const REFACTOR_TERMS =
  /\b(?:refactor\w*|rename[sd]?|restructure\w*|clean\s*up|cleanup)\b|重构|重命名|整理/i;

const FIX_TERMS = /\b(?:fix(?:es|ed|ing)?|bugs?|resolve[sd]?|resolves)\b|修复|解决|修好/i;

const API_TERMS =
  /\b(?:apis?|endpoints?|commands?|cli|flags?|options?|fields?|schemas?|routes?|methods?|functions?|exports?|interfaces?|types?)\b|接口|命令行|参数|字段|路由|方法|函数|导出|类型/i;

const ADD_API_VERBS =
  /\b(?:add|adds|added|implement|implements|implemented|introduce|introduces|introduced|expose|exposes|exposed|support|supports|supported|create|creates|created|write|writes|written)\b|新增|添加|增加|实现|支持|暴露|创建|编写|完善/i;

const SYMBOL_STOPWORDS: Record<string, true> = Object.fromEntries(
  [
    "add",
    "adds",
    "added",
    "implement",
    "implements",
    "implemented",
    "introduce",
    "introduces",
    "introduced",
    "expose",
    "exposes",
    "exposed",
    "support",
    "supports",
    "supported",
    "new",
    "update",
    "updates",
    "updated",
    "fix",
    "fixes",
    "fixed",
    "refactor",
    "refactors",
    "refactored",
    "rename",
    "renames",
    "renamed",
    "create",
    "creates",
    "created",
    "write",
    "writes",
    "written",
    "remove",
    "removes",
    "removed",
    "change",
    "changes",
    "changed",
    "document",
    "documents",
    "documented",
    "api",
    "apis",
    "endpoint",
    "endpoints",
    "command",
    "commands",
    "cli",
    "flag",
    "flags",
    "option",
    "options",
    "field",
    "fields",
    "schema",
    "schemas",
    "route",
    "routes",
    "method",
    "methods",
    "function",
    "functions",
    "export",
    "exports",
    "interface",
    "interfaces",
    "type",
    "types",
    "test",
    "tests",
    "unit",
    "spec",
    "specs",
    "doc",
    "docs",
    "documentation",
    "readme",
    "guide",
    "guides",
    "changelog",
    "comment",
    "comments",
    "for",
    "the",
    "and",
    "with",
    "from",
    "into",
    "only",
    "behavior",
    "behaviour",
    "issue",
    "issues",
    "bug",
    "bugs",
    "pr",
    "this",
    "that",
    "now",
    "also",
    "use",
    "uses",
    "used",
    "no",
    "not",
    "change",
    "changes",
    "changed",
  ].map((word) => [word.toLowerCase(), true] as const)
);

export interface ExtractedStatement {
  text: string;
  isTitle: boolean;
}

export function classifyStatement(
  text: string,
  isTitle = false
): ClaimKind | null {
  const hasAction = ACTION_TERMS.test(text);
  if (TEST_TERMS.test(text) && hasAction) {
    return "adds_tests";
  }
  if (DOC_TERMS.test(text) && hasAction) {
    return "updates_docs";
  }
  if (REFACTOR_TERMS.test(text)) {
    return "refactor_only";
  }
  if (FIX_TERMS.test(text)) {
    return "fixes";
  }
  if (API_TERMS.test(text) && ADD_API_VERBS.test(text)) {
    return "adds_api";
  }
  if (isTitle && hasAction) {
    return "other";
  }
  return null;
}

function collectStatements(pr: PrMeta): ExtractedStatement[] {
  const statements: ExtractedStatement[] = [];
  const title = pr.title.trim();
  if (title) {
    statements.push({ text: title, isTitle: true });
  }

  let inFence = false;
  for (const rawLine of pr.body.split(/\r?\n/)) {
    const trimmed = rawLine.trim();
    if (/^```/.test(trimmed)) {
      inFence = !inFence;
      continue;
    }
    if (inFence || !trimmed) {
      continue;
    }
    if (/^#{1,6}\s/.test(trimmed)) {
      continue;
    }
    const stripped = trimmed.replace(/^(?:[-*+]|\d+[.)])\s+/, "").trim();
    if (stripped.length < 6) {
      continue;
    }
    statements.push({ text: stripped, isTitle: false });
  }
  return statements;
}

/**
 * P1 offline extractor. It is intentionally conservative: it only turns
 * lines with an explicit action verb and a recognizable object into claims.
 * P2 will replace or augment this with an LLM extractor behind the same
 * ClaimDraft schema contract.
 */
export function extractHeuristicClaims(
  pr: PrMeta,
  options: { maxClaims?: number } = {}
): ClaimDraft[] {
  const maxClaims = options.maxClaims ?? MAX_CLAIMS;
  if (maxClaims <= 0) {
    return [];
  }

  const claims: ClaimDraft[] = [];
  const seen = new Set<string>();
  for (const statement of collectStatements(pr)) {
    const quote = statement.text.slice(0, 300);
    const kind = classifyStatement(quote, statement.isTitle);
    if (!kind) {
      continue;
    }
    const key = quote.replace(/\s+/g, " ").trim().toLowerCase();
    if (seen.has(key)) {
      continue;
    }
    seen.add(key);
    claims.push({
      id: `claim-${claims.length + 1}`,
      quote,
      kind,
    });
    if (claims.length >= maxClaims) {
      break;
    }
  }
  return claims;
}

/**
 * Pulls concrete identifiers/paths/flags out of a claim sentence so the
 * deterministic checker can search the added lines of the diff. Generic
 * words (adds, API, tests, docs...) are filtered out.
 */
export function extractSymbolCandidates(quote: string): string[] {
  const candidates: string[] = [];
  const seen = new Set<string>();
  const push = (value: string): void => {
    const cleaned = value.trim();
    if (!cleaned || cleaned.length > 100) {
      return;
    }
    if (SYMBOL_STOPWORDS[cleaned.toLowerCase()]) {
      return;
    }
    if (!seen.has(cleaned)) {
      seen.add(cleaned);
      candidates.push(cleaned);
    }
  };

  for (const match of quote.matchAll(/`([^`]{2,100})`/g)) {
    push(match[1] ?? "");
  }
  for (const match of quote.matchAll(/(?:^|\s)(\/?(?:[\w.-]+\/)+[\w.-]+)/g)) {
    push(match[1] ?? "");
  }
  for (const match of quote.matchAll(/\b[\w.-]+\.(?:ts|tsx|js|jsx|mjs|cjs|py|go|rs|java|kt|md|json|ya?ml|toml|sh)\b/g)) {
    push(match[0]);
  }
  for (const match of quote.matchAll(/(?:^|\s)(--[a-z0-9][a-z0-9-]{1,40})/gi)) {
    push(match[1] ?? "");
  }
  for (const match of quote.matchAll(/\b[A-Za-z_][A-Za-z0-9_]{2,60}\b/g)) {
    push(match[0]);
  }

  return candidates.slice(0, 8);
}
