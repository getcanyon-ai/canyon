// @vitest-environment node
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import ts from "typescript";
import { describe, expect, it } from "vitest";
import { FLEET, GET_STARTED, PEOPLE, S } from "./strings";

const experience = readFileSync(new URL("../../design/EXPERIENCE.md", import.meta.url), "utf8");

describe("the strings registry", () => {
  const { steps, ...started } = GET_STARTED;
  for (const [key, value] of [...Object.entries(S), ...Object.entries(FLEET), ...Object.entries(started), ...Object.entries(steps), ...Object.entries(PEOPLE)]) {
    it(`${key} appears verbatim in design/EXPERIENCE.md`, () => {
      expect(experience).toContain(value);
    });
  }
});

// Every text the dashboard's code holds, as the compiler parses it: strings, template parts and JSX text, never a
// comment. Tests are left out: they may name the old separator to prove it gone.
const texts = (dir: string): string[] => readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
  const path = join(dir, entry.name);
  if (entry.isDirectory()) return texts(path);
  if (!/\.tsx?$/.test(entry.name) || /\.test\.tsx?$/.test(entry.name)) return [];
  const found: string[] = [];
  const visit = (node: ts.Node) => {
    if (ts.isStringLiteralLike(node) || ts.isTemplateHead(node) || ts.isTemplateMiddle(node) || ts.isTemplateTail(node) || ts.isJsxText(node)) found.push(`${path}: ${node.text}`);
    ts.forEachChild(node, visit);
  };
  visit(ts.createSourceFile(path, readFileSync(path, "utf8"), ts.ScriptTarget.Latest, true, path.endsWith(".tsx") ? ts.ScriptKind.TSX : ts.ScriptKind.TS));
  return found;
});

// The hand-off's two tokens go by the names a person reads on the page: the platform token and the External Secrets
// token, never the host token or the fetch-only token (#273). The audit action the server stores keeps its name, and
// the dashboard reads it as its own words.
describe("the hand-off's tokens", () => {
  it("are never called by their old names in any text the dashboard shows", () => {
    const stored = ": replace platform repo host token";
    expect(texts(new URL(".", import.meta.url).pathname).filter((text) => /host token|fetch-only/i.test(text) && !text.endsWith(stored))).toEqual([]);
  });
});

// A settings path has one separator, the menu's: Settings › Outbound calls, never Settings → Outbound (#2848).
describe("a settings path", () => {
  it("is written Settings › X in every text the dashboard shows", () => {
    expect(texts(new URL(".", import.meta.url).pathname).filter((text) => text.includes("Settings →"))).toEqual([]);
  });
});
