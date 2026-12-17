import { describe, expect, it } from "vitest";
import {
  findTsSymbolOnAddedLines,
  supportsAstSymbolSearch,
} from "../src/ast.js";

describe("findTsSymbolOnAddedLines", () => {
  it("finds a function declaration on an added line", () => {
    const content = "export function getUser() {}\n";
    const matches = findTsSymbolOnAddedLines(
      "src/api.ts",
      content,
      new Set([1]),
      "getUser"
    );
    expect(matches).toEqual([{ line: 1, name: "getUser" }]);
  });

  it("ignores declarations on unchanged lines", () => {
    const content = "export function getUser() {}\nexport function other() {}\n";
    const matches = findTsSymbolOnAddedLines(
      "src/api.ts",
      content,
      new Set([2]),
      "getUser"
    );
    expect(matches).toEqual([]);
  });

  it("does not treat comments or strings as declarations", () => {
    const content = "// getUser\nconst label = 'getUser';\n";
    const matches = findTsSymbolOnAddedLines(
      "src/api.ts",
      content,
      new Set([1, 2]),
      "getUser"
    );
    expect(matches).toEqual([]);
  });

  it("finds classes, interfaces, types, variables, and methods", () => {
    const content = `export class Parser {}
export interface User {}
export type Id = string;
export const value = 1;
class Holder { getUser() {} }
`;
    const matches = findTsSymbolOnAddedLines(
      "src/api.ts",
      content,
      new Set([1, 2, 3, 4, 5]),
      "getUser"
    );
    expect(matches).toEqual([{ line: 5, name: "getUser" }]);
    expect(
      findTsSymbolOnAddedLines(
        "src/api.ts",
        content,
        new Set([1, 2, 3, 4, 5]),
        "Parser"
      )
    ).toEqual([{ line: 1, name: "Parser" }]);
    expect(
      findTsSymbolOnAddedLines(
        "src/api.ts",
        content,
        new Set([1, 2, 3, 4, 5]),
        "User"
      )
    ).toEqual([{ line: 2, name: "User" }]);
  });

  it("returns no matches for non-identifier queries or non-TS files", () => {
    const content = "export function getUser() {}\n";
    expect(
      findTsSymbolOnAddedLines("src/api.ts", content, new Set([1]), "--json")
    ).toEqual([]);
    expect(
      findTsSymbolOnAddedLines("config.yml", content, new Set([1]), "getUser")
    ).toEqual([]);
  });

  it("recognizes TS-family paths", () => {
    expect(supportsAstSymbolSearch("src/api.ts")).toBe(true);
    expect(supportsAstSymbolSearch("src/App.tsx")).toBe(true);
    expect(supportsAstSymbolSearch("src/api.js")).toBe(true);
    expect(supportsAstSymbolSearch("README.md")).toBe(false);
    expect(supportsAstSymbolSearch("src/api.py")).toBe(false);
  });
});
