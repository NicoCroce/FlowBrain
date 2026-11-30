import { readFileSync } from "node:fs";
import { join } from "node:path";
import ts from "typescript";
import type { RepoFuente } from "../tipos.js";
import { corto, tipoUtil } from "./comun.js";
import { baseVacia, type AnotacionBase, type BaseArchivo, type CampoBase, type ParametroBase, type SimboloBase, type ValorBase } from "./tipos.js";

/**
 * Base de TS/JS (dec. 284), con el árbol sintáctico de TypeScript (sin programa ni tipos): la misma representación que
 * los lectores de tree-sitter. No reemplaza al ts-parser, que sigue dando los símbolos y llamadas del índice con
 * tipos: la usan las reglas del perfil del proyecto, que necesitan los hechos crudos (decoradores con argumentos,
 * receptores como están escritos, claves de objetos, a qué nombre se asigna una llamada).
 */
export const ES_TS_JS = /\.(ts|tsx|mts|cts|js|jsx|mjs|cjs)$/;

const linea = (sf: ts.SourceFile, n: ts.Node) => sf.getLineAndCharacterOfPosition(n.getStart(sf)).line + 1;
const finDe = (sf: ts.SourceFile, n: ts.Node) => sf.getLineAndCharacterOfPosition(n.getEnd()).line + 1;
const nombreDe = (n: ts.PropertyName | ts.BindingName | undefined): string | null =>
  !n ? null : ts.isIdentifier(n) || ts.isStringLiteral(n) || ts.isNumericLiteral(n) || ts.isPrivateIdentifier(n) ? n.text : null;

function valorDe(sf: ts.SourceFile, e: ts.Expression): ValorBase {
  const texto = corto(e.getText(sf));
  if (ts.isStringLiteral(e) || ts.isNoSubstitutionTemplateLiteral(e)) return { texto, literal: e.text };
  if (ts.isNewExpression(e)) return { texto, nuevo: e.expression.getText(sf).split(".").pop()! };
  if (ts.isIdentifier(e) || ts.isPropertyAccessExpression(e) || e.kind === ts.SyntaxKind.ThisKeyword) return { texto, nombre: e.getText(sf).replace(/\s+/g, "") };
  if (ts.isObjectLiteralExpression(e)) {
    const campos: Record<string, ValorBase> = {};
    for (const p of e.properties) {
      if (ts.isPropertyAssignment(p)) {
        const k = nombreDe(p.name);
        if (k) campos[k] = valorDe(sf, p.initializer);
      } else if (ts.isShorthandPropertyAssignment(p)) campos[p.name.text] = { texto: p.name.text, nombre: p.name.text };
    }
    return { texto, campos };
  }
  if (ts.isAsExpression(e) || ts.isParenthesizedExpression(e) || ts.isNonNullExpression(e)) return valorDe(sf, e.expression);
  return { texto };
}

function decoradores(sf: ts.SourceFile, n: ts.Node): AnotacionBase[] {
  const ds = ts.canHaveDecorators(n) ? (ts.getDecorators(n) ?? []) : [];
  return ds.map((d) => {
    const e = d.expression;
    if (ts.isCallExpression(e)) return { nombre: e.expression.getText(sf), linea: linea(sf, d), args: e.arguments.map((a) => valorDe(sf, a)) };
    return { nombre: e.getText(sf), linea: linea(sf, d), args: [] };
  });
}

const params = (sf: ts.SourceFile, ps: ts.NodeArray<ts.ParameterDeclaration>): ParametroBase[] =>
  ps.flatMap((p) => {
    const n = nombreDe(p.name);
    return n ? [{ nombre: n, ...(p.type ? { tipo: p.type.getText(sf) } : {}) }] : [];
  });

/** El nombre al que se asigna el valor de `n`: clave de objeto, variable, propiedad o campo. */
function asignado(n: ts.Node): string | null {
  let x: ts.Node = n;
  while (x.parent && (ts.isAwaitExpression(x.parent) || ts.isParenthesizedExpression(x.parent) || ts.isAsExpression(x.parent))) x = x.parent;
  const p = x.parent;
  if (!p) return null;
  if (ts.isPropertyAssignment(p) && p.initializer === x) return nombreDe(p.name);
  if (ts.isVariableDeclaration(p) && p.initializer === x) return nombreDe(p.name);
  if (ts.isPropertyDeclaration(p) && p.initializer === x) return nombreDe(p.name);
  if (ts.isBinaryExpression(p) && p.right === x && p.operatorToken.kind === ts.SyntaxKind.EqualsToken) return p.left.getText().split(".").pop() ?? null;
  return null;
}

export function leerTypescript(src: string, ruta: string): BaseArchivo {
  const sf = ts.createSourceFile(ruta, src, ts.ScriptTarget.Latest, true, /\.(tsx|jsx)$/.test(ruta) ? ts.ScriptKind.TSX : /\.[cm]?js$/.test(ruta) ? ts.ScriptKind.JS : ts.ScriptKind.TS);
  const out = baseVacia(ruta, "typescript");
  const diag = (sf as unknown as { parseDiagnostics?: ts.Diagnostic[] }).parseDiagnostics ?? [];
  out.errores = [...new Set(diag.map((d) => sf.getLineAndCharacterOfPosition(d.start ?? 0).line + 1))].sort((a, b) => a - b);

  const visitar = (n: ts.Node, desde: string | null, clase: SimboloBase | null, enError: boolean) => {
    if (ts.isImportDeclaration(n) && ts.isStringLiteral(n.moduleSpecifier)) {
      const c = n.importClause;
      const nombres: Array<{ nombre: string; alias: string }> = [];
      let alias: string | undefined;
      if (c?.name) nombres.push({ nombre: "default", alias: c.name.text });
      if (c?.namedBindings && ts.isNamedImports(c.namedBindings)) for (const e of c.namedBindings.elements) nombres.push({ nombre: (e.propertyName ?? e.name).text, alias: e.name.text });
      if (c?.namedBindings && ts.isNamespaceImport(c.namedBindings)) alias = c.namedBindings.name.text;
      out.imports.push({ modulo: n.moduleSpecifier.text, nombres, ...(alias ? { alias } : {}), linea: linea(sf, n) });
      return;
    }
    if (ts.isClassDeclaration(n) || ts.isClassExpression(n)) {
      const nombre = n.name?.text ?? (n.parent && ts.isVariableDeclaration(n.parent) ? nombreDe(n.parent.name) : null);
      if (nombre) {
        const bases = (n.heritageClauses ?? []).flatMap((h) => h.types.map((t) => t.expression.getText(sf).split(".").pop()!));
        const campos: CampoBase[] = [];
        const s: SimboloBase = { nombre, tipo: "clase", linea: linea(sf, n), fin: finDe(sf, n), ...(bases.length ? { bases } : {}), anotaciones: decoradores(sf, n), campos };
        out.simbolos.push(s);
        for (const m of n.members) {
          if (ts.isPropertyDeclaration(m)) {
            const k = nombreDe(m.name);
            const tipo = m.type?.getText(sf) ?? (m.initializer && ts.isNewExpression(m.initializer) ? m.initializer.expression.getText(sf) : null);
            if (k && tipo) campos.push({ nombre: k, tipo: tipoUtil(tipo), linea: linea(sf, m) });
          }
          if (ts.isConstructorDeclaration(m)) {
            for (const p of m.parameters) {
              const k = nombreDe(p.name);
              // Un parámetro con modificador es un campo; sin modificador, igual se registra: un contenedor que inyecta
              // por nombre (Awilix CLASSIC) lo guarda en un campo con otro nombre, y la regla del perfil lo sabe.
              if (k && p.type) campos.push({ nombre: k, tipo: tipoUtil(p.type.getText(sf)), linea: linea(sf, p) });
            }
          }
        }
        for (const m of n.members) {
          const k = ts.isMethodDeclaration(m) || ts.isGetAccessor(m) || (ts.isPropertyDeclaration(m) && m.initializer && (ts.isArrowFunction(m.initializer) || ts.isFunctionExpression(m.initializer))) ? nombreDe(m.name!) : ts.isConstructorDeclaration(m) ? "constructor" : null;
          if (!k) {
            visitar(m, nombre, s, false);
            continue;
          }
          const fn = ts.isPropertyDeclaration(m) ? (m.initializer as ts.FunctionLikeDeclaration) : (m as ts.FunctionLikeDeclaration);
          if (k !== "constructor") out.simbolos.push({ nombre: `${nombre}.${k}`, tipo: "metodo", clase: nombre, linea: linea(sf, m), fin: finDe(sf, m), anotaciones: decoradores(sf, m), params: params(sf, fn.parameters) });
          ts.forEachChild(m, (c) => visitar(c, k === "constructor" ? nombre : `${nombre}.${k}`, s, false));
        }
        return;
      }
    }
    if (ts.isInterfaceDeclaration(n)) {
      out.simbolos.push({ nombre: n.name.text, tipo: "interfaz", linea: linea(sf, n), fin: finDe(sf, n), anotaciones: [], ...(n.heritageClauses ? { bases: n.heritageClauses.flatMap((h) => h.types.map((t) => t.expression.getText(sf).split(".").pop()!)) } : {}) });
      return;
    }
    if (!desde && ts.isFunctionDeclaration(n) && n.name) {
      out.simbolos.push({ nombre: n.name.text, tipo: "funcion", linea: linea(sf, n), fin: finDe(sf, n), anotaciones: [], params: params(sf, n.parameters) });
      ts.forEachChild(n, (c) => visitar(c, n.name!.text, null, false));
      return;
    }
    if (!desde && ts.isVariableDeclaration(n) && ts.isIdentifier(n.name) && n.initializer && (ts.isArrowFunction(n.initializer) || ts.isFunctionExpression(n.initializer))) {
      out.simbolos.push({ nombre: n.name.text, tipo: "funcion", linea: linea(sf, n), fin: finDe(sf, n), anotaciones: [], params: params(sf, n.initializer.parameters) });
      ts.forEachChild(n, (c) => visitar(c, (n.name as ts.Identifier).text, null, false));
      return;
    }
    if (ts.isCatchClause(n)) {
      ts.forEachChild(n, (c) => visitar(c, desde, clase, true));
      return;
    }
    if (ts.isVariableDeclaration(n) && ts.isIdentifier(n.name) && n.initializer && ts.isNewExpression(n.initializer)) {
      out.locales.push({ desde, nombre: n.name.text, tipo: n.initializer.expression.getText(sf).split(".").pop()!, linea: linea(sf, n) });
    }
    if (ts.isCallExpression(n)) {
      const e = n.expression;
      let receptor: string | null = null;
      let nombre: string | null = null;
      if (ts.isIdentifier(e)) nombre = e.text;
      else if (ts.isPropertyAccessExpression(e)) {
        nombre = e.name.text;
        receptor = corto(e.expression.getText(sf)).replace(/\s+/g, "");
      }
      // El callback de `.catch(cb)` es camino de error.
      const errorCb = nombre === "catch" && receptor !== null;
      if (nombre) {
        const asignadoA = asignado(n);
        out.llamadas.push({ desde, linea: linea(sf, n), fin: finDe(sf, n), receptor, nombre, args: n.arguments.map((a) => valorDe(sf, a)), ...(enError ? { siFalla: true as const } : {}), texto: corto(n.getText(sf)), ...(asignadoA ? { asignadoA } : {}) });
      }
      visitar(n.expression, desde, clase, enError);
      for (const a of n.arguments) visitar(a, desde, clase, enError || errorCb);
      return;
    }
    ts.forEachChild(n, (c) => visitar(c, desde, clase, enError));
  };
  ts.forEachChild(sf, (c) => visitar(c, null, null, false));
  return out;
}

/** La base de los archivos TS/JS de un repo (o de los que pasan `filtro`). */
export function leerBaseTypescript(repo: RepoFuente, filtro: (ruta: string) => boolean = () => true): BaseArchivo[] {
  const out: BaseArchivo[] = [];
  for (const ruta of repo.archivos) {
    if (!ES_TS_JS.test(ruta) || ruta.endsWith(".d.ts") || !filtro(ruta)) continue;
    try {
      out.push(leerTypescript(readFileSync(join(repo.raiz, ruta), "utf8"), ruta));
    } catch {
      /* ilegible: el listado ya lo avisa */
    }
  }
  return out;
}
