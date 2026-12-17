import ts from "typescript";

export interface AstSymbolMatch {
  line: number;
  name: string;
}

export function supportsAstSymbolSearch(path: string): boolean {
  return /\.(ts|tsx|js|jsx|mjs|cjs)$/i.test(path);
}

function scriptKindFor(path: string): ts.ScriptKind {
  if (/\.tsx$/i.test(path)) {
    return ts.ScriptKind.TSX;
  }
  if (/\.jsx$/i.test(path)) {
    return ts.ScriptKind.JSX;
  }
  if (/\.(js|mjs|cjs)$/i.test(path)) {
    return ts.ScriptKind.JS;
  }
  return ts.ScriptKind.TS;
}

/**
 * Returns the declaration name node when the AST node introduces a named
 * symbol. Keeping this narrow avoids treating string literals or comments as
 * declarations; text search remains the fallback in tools.ts.
 */
function declarationNameNode(node: ts.Node): ts.Node | undefined {
  let name: ts.DeclarationName | undefined;
  if (ts.isFunctionDeclaration(node)) name = node.name;
  else if (ts.isClassDeclaration(node)) name = node.name;
  else if (ts.isInterfaceDeclaration(node)) name = node.name;
  else if (ts.isTypeAliasDeclaration(node)) name = node.name;
  else if (ts.isEnumDeclaration(node)) name = node.name;
  else if (ts.isMethodDeclaration(node)) name = node.name;
  else if (ts.isPropertyDeclaration(node)) name = node.name;
  else if (ts.isGetAccessorDeclaration(node)) name = node.name;
  else if (ts.isSetAccessorDeclaration(node)) name = node.name;
  else if (ts.isVariableDeclaration(node)) name = node.name;
  else if (ts.isMethodSignature(node)) name = node.name;
  else if (ts.isPropertySignature(node)) name = node.name;
  else if (ts.isFunctionExpression(node) || ts.isClassExpression(node)) {
    name = node.name;
  }
  if (!name) {
    return undefined;
  }
  if (ts.isIdentifier(name) || ts.isStringLiteral(name) || ts.isNumericLiteral(name)) {
    return name;
  }
  return undefined;
}

/**
 * Finds named declarations whose identifier appears on an added line.
 * Only simple identifier queries are AST-searchable; paths/flags fall back to
 * text search in ReadOnlyTools.searchSymbol.
 */
export function findTsSymbolOnAddedLines(
  filePath: string,
  content: string,
  addedLines: ReadonlySet<number>,
  query: string
): AstSymbolMatch[] {
  if (!supportsAstSymbolSearch(filePath)) {
    return [];
  }
  if (!/^[A-Za-z_$][A-Za-z0-9_$]*$/.test(query)) {
    return [];
  }
  const sourceFile = ts.createSourceFile(
    filePath,
    content,
    ts.ScriptTarget.Latest,
    true,
    scriptKindFor(filePath)
  );
  const seen = new Set<string>();
  const matches: AstSymbolMatch[] = [];

  const visit = (node: ts.Node): void => {
    const nameNode = declarationNameNode(node);
    if (nameNode) {
      const name = nameNode.getText(sourceFile);
      if (name === query) {
        const position = nameNode.getStart(sourceFile);
        const line =
          sourceFile.getLineAndCharacterOfPosition(position).line + 1;
        const key = `${line}:${name}`;
        if (addedLines.has(line) && !seen.has(key)) {
          seen.add(key);
          matches.push({ line, name });
        }
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(sourceFile);
  return matches.sort((left, right) => left.line - right.line);
}
