import { readFileSync } from "node:fs";
import { join } from "node:path";
import ts from "typescript";
import type { SourceRepo } from "../types.js";
import { short, utilType } from "./common.js";
import { emptyBase, type BaseAnnotation, type FileBase, type BaseField, type BaseParameter, type BaseSymbol, type BaseValue } from "./types.js";

/**
 * TS/JS base (dec. 284), with the TypeScript syntax tree (without program or types): the same representation as the
 * tree-sitter readers. It does not replace ts-parser, which keeps giving the index's symbols and calls with types: it
 * is used by the project profile rules, which need the raw facts (decorators with arguments, receivers as written,
 * object keys, which name a call is assigned to).
 */
export const IS_TS_JS = /\.(ts|tsx|mts|cts|js|jsx|mjs|cjs)$/;

const line = (sf: ts.SourceFile, n: ts.Node) => sf.getLineAndCharacterOfPosition(n.getStart(sf)).line + 1;
const endOf = (sf: ts.SourceFile, n: ts.Node) => sf.getLineAndCharacterOfPosition(n.getEnd()).line + 1;
const nameOf = (n: ts.PropertyName | ts.BindingName | undefined): string | null =>
  !n ? null : ts.isIdentifier(n) || ts.isStringLiteral(n) || ts.isNumericLiteral(n) || ts.isPrivateIdentifier(n) ? n.text : null;

function valueOf(sf: ts.SourceFile, e: ts.Expression): BaseValue {
  const text = short(e.getText(sf));
  if (ts.isStringLiteral(e) || ts.isNoSubstitutionTemplateLiteral(e)) return { text, literal: e.text };
  if (ts.isNewExpression(e)) return { text, new: e.expression.getText(sf).split(".").pop()! };
  if (ts.isIdentifier(e) || ts.isPropertyAccessExpression(e) || e.kind === ts.SyntaxKind.ThisKeyword) return { text, name: e.getText(sf).replace(/\s+/g, "") };
  if (ts.isObjectLiteralExpression(e)) {
    const fields: Record<string, BaseValue> = {};
    for (const p of e.properties) {
      if (ts.isPropertyAssignment(p)) {
        const k = nameOf(p.name);
        if (k) fields[k] = valueOf(sf, p.initializer);
      } else if (ts.isShorthandPropertyAssignment(p)) fields[p.name.text] = { text: p.name.text, name: p.name.text };
    }
    return { text, fields };
  }
  if (ts.isAsExpression(e) || ts.isParenthesizedExpression(e) || ts.isNonNullExpression(e)) return valueOf(sf, e.expression);
  return { text };
}

function decorators(sf: ts.SourceFile, n: ts.Node): BaseAnnotation[] {
  const ds = ts.canHaveDecorators(n) ? (ts.getDecorators(n) ?? []) : [];
  return ds.map((d) => {
    const e = d.expression;
    if (ts.isCallExpression(e)) return { name: e.expression.getText(sf), line: line(sf, d), args: e.arguments.map((a) => valueOf(sf, a)) };
    return { name: e.getText(sf), line: line(sf, d), args: [] };
  });
}

const params = (sf: ts.SourceFile, ps: ts.NodeArray<ts.ParameterDeclaration>): BaseParameter[] =>
  ps.flatMap((p) => {
    const n = nameOf(p.name);
    return n ? [{ name: n, ...(p.type ? { type: p.type.getText(sf) } : {}) }] : [];
  });

/** The name the value of `n` is assigned to: object key, variable, property or field. */
function assigned(n: ts.Node): string | null {
  let x: ts.Node = n;
  while (x.parent && (ts.isAwaitExpression(x.parent) || ts.isParenthesizedExpression(x.parent) || ts.isAsExpression(x.parent))) x = x.parent;
  const p = x.parent;
  if (!p) return null;
  if (ts.isPropertyAssignment(p) && p.initializer === x) return nameOf(p.name);
  if (ts.isVariableDeclaration(p) && p.initializer === x) return nameOf(p.name);
  if (ts.isPropertyDeclaration(p) && p.initializer === x) return nameOf(p.name);
  if (ts.isBinaryExpression(p) && p.right === x && p.operatorToken.kind === ts.SyntaxKind.EqualsToken) return p.left.getText().split(".").pop() ?? null;
  return null;
}

export function readTypescript(src: string, path: string): FileBase {
  const sf = ts.createSourceFile(path, src, ts.ScriptTarget.Latest, true, /\.(tsx|jsx)$/.test(path) ? ts.ScriptKind.TSX : /\.[cm]?js$/.test(path) ? ts.ScriptKind.JS : ts.ScriptKind.TS);
  const out = emptyBase(path, "typescript");
  const diag = (sf as unknown as { parseDiagnostics?: ts.Diagnostic[] }).parseDiagnostics ?? [];
  out.errors = [...new Set(diag.map((d) => sf.getLineAndCharacterOfPosition(d.start ?? 0).line + 1))].sort((a, b) => a - b);

  const visit = (n: ts.Node, fromCommit: string | null, cls: BaseSymbol | null, inError: boolean) => {
    if (ts.isImportDeclaration(n) && ts.isStringLiteral(n.moduleSpecifier)) {
      const c = n.importClause;
      const names: Array<{ name: string; alias: string }> = [];
      let alias: string | undefined;
      if (c?.name) names.push({ name: "default", alias: c.name.text });
      if (c?.namedBindings && ts.isNamedImports(c.namedBindings)) for (const e of c.namedBindings.elements) names.push({ name: (e.propertyName ?? e.name).text, alias: e.name.text });
      if (c?.namedBindings && ts.isNamespaceImport(c.namedBindings)) alias = c.namedBindings.name.text;
      out.imports.push({ module: n.moduleSpecifier.text, names, ...(alias ? { alias } : {}), line: line(sf, n) });
      return;
    }
    if (ts.isClassDeclaration(n) || ts.isClassExpression(n)) {
      const name = n.name?.text ?? (n.parent && ts.isVariableDeclaration(n.parent) ? nameOf(n.parent.name) : null);
      if (name) {
        const bases = (n.heritageClauses ?? []).flatMap((h) => h.types.map((t) => t.expression.getText(sf).split(".").pop()!));
        const fields: BaseField[] = [];
        const s: BaseSymbol = { name, type: "class", line: line(sf, n), end: endOf(sf, n), ...(bases.length ? { bases } : {}), annotations: decorators(sf, n), fields };
        out.symbols.push(s);
        for (const m of n.members) {
          if (ts.isPropertyDeclaration(m)) {
            const k = nameOf(m.name);
            const type = m.type?.getText(sf) ?? (m.initializer && ts.isNewExpression(m.initializer) ? m.initializer.expression.getText(sf) : null);
            if (k && type) fields.push({ name: k, type: utilType(type), line: line(sf, m) });
          }
          if (ts.isConstructorDeclaration(m)) {
            for (const p of m.parameters) {
              const k = nameOf(p.name);
              // A parameter with a modifier is a field; without a modifier, it is registered anyway: a container that
              // injects by name (Awilix CLASSIC) stores it in a field with another name, and the profile rule knows it.
              if (k && p.type) fields.push({ name: k, type: utilType(p.type.getText(sf)), line: line(sf, p) });
            }
          }
        }
        for (const m of n.members) {
          const k = ts.isMethodDeclaration(m) || ts.isGetAccessor(m) || (ts.isPropertyDeclaration(m) && m.initializer && (ts.isArrowFunction(m.initializer) || ts.isFunctionExpression(m.initializer))) ? nameOf(m.name!) : ts.isConstructorDeclaration(m) ? "constructor" : null;
          if (!k) {
            visit(m, name, s, false);
            continue;
          }
          const fn = ts.isPropertyDeclaration(m) ? (m.initializer as ts.FunctionLikeDeclaration) : (m as ts.FunctionLikeDeclaration);
          if (k !== "constructor") out.symbols.push({ name: `${name}.${k}`, type: "method", class: name, line: line(sf, m), end: endOf(sf, m), annotations: decorators(sf, m), params: params(sf, fn.parameters) });
          ts.forEachChild(m, (c) => visit(c, k === "constructor" ? name : `${name}.${k}`, s, false));
        }
        return;
      }
    }
    if (ts.isInterfaceDeclaration(n)) {
      out.symbols.push({ name: n.name.text, type: "interface", line: line(sf, n), end: endOf(sf, n), annotations: [], ...(n.heritageClauses ? { bases: n.heritageClauses.flatMap((h) => h.types.map((t) => t.expression.getText(sf).split(".").pop()!)) } : {}) });
      return;
    }
    if (!fromCommit && ts.isFunctionDeclaration(n) && n.name) {
      out.symbols.push({ name: n.name.text, type: "function", line: line(sf, n), end: endOf(sf, n), annotations: [], params: params(sf, n.parameters) });
      ts.forEachChild(n, (c) => visit(c, n.name!.text, null, false));
      return;
    }
    if (!fromCommit && ts.isVariableDeclaration(n) && ts.isIdentifier(n.name) && n.initializer && (ts.isArrowFunction(n.initializer) || ts.isFunctionExpression(n.initializer))) {
      out.symbols.push({ name: n.name.text, type: "function", line: line(sf, n), end: endOf(sf, n), annotations: [], params: params(sf, n.initializer.parameters) });
      ts.forEachChild(n, (c) => visit(c, (n.name as ts.Identifier).text, null, false));
      return;
    }
    if (ts.isCatchClause(n)) {
      ts.forEachChild(n, (c) => visit(c, fromCommit, cls, true));
      return;
    }
    if (ts.isVariableDeclaration(n) && ts.isIdentifier(n.name) && n.initializer && ts.isNewExpression(n.initializer)) {
      out.local.push({ from: fromCommit, name: n.name.text, type: n.initializer.expression.getText(sf).split(".").pop()!, line: line(sf, n) });
    }
    if (ts.isCallExpression(n)) {
      const e = n.expression;
      let receiver: string | null = null;
      let name: string | null = null;
      if (ts.isIdentifier(e)) name = e.text;
      else if (ts.isPropertyAccessExpression(e)) {
        name = e.name.text;
        receiver = short(e.expression.getText(sf)).replace(/\s+/g, "");
      }
      // The callback of `.catch(cb)` is an error path.
      const errorCb = name === "catch" && receiver !== null;
      if (name) {
        const assignedTo = assigned(n);
        out.calls.push({ from: fromCommit, line: line(sf, n), end: endOf(sf, n), receiver, name, args: n.arguments.map((a) => valueOf(sf, a)), ...(inError ? { onFailure: true as const } : {}), text: short(n.getText(sf)), ...(assignedTo ? { assignedTo } : {}) });
      }
      visit(n.expression, fromCommit, cls, inError);
      for (const a of n.arguments) visit(a, fromCommit, cls, inError || errorCb);
      return;
    }
    ts.forEachChild(n, (c) => visit(c, fromCommit, cls, inError));
  };
  ts.forEachChild(sf, (c) => visit(c, null, null, false));
  return out;
}

/** The base of the TS/JS files of a repo (or of those that pass `filter`). */
export function readBaseTypescript(repo: SourceRepo, filter: (path: string) => boolean = () => true): FileBase[] {
  const out: FileBase[] = [];
  for (const path of repo.files) {
    if (!IS_TS_JS.test(path) || path.endsWith(".d.ts") || !filter(path)) continue;
    try {
      out.push(readTypescript(readFileSync(join(repo.root, path), "utf8"), path));
    } catch {
      /* ilegible: el listado ya lo avisa */
    }
  }
  return out;
}
