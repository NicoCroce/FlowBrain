import { posix } from "node:path";
import type { Node } from "web-tree-sitter";
import { campo, corto, fin, hijos, linea, lineasConError, valor } from "./comun.js";
import { baseVacia, type BaseArchivo, type CampoBase, type ParametroBase, type SimboloBase, type ValorBase } from "./tipos.js";

/**
 * Base de Ruby: clases y módulos (con superclase e `include` como bases, y las llamadas de nivel de clase tipo DSL
 * —`before_action`, `has_many`, `queue_as`— como anotaciones), métodos (`def x` → `Clase.x`, `def self.x` →
 * `Clase.x`, top-level → función), `require`/`require_relative`, campos creados con `@x = X.new`, locales `x = X.new`,
 * llamadas con receptor (`@repo`, `User`, `self`) y argumentos, las llamadas sin paréntesis ni argumentos (un
 * identificador suelto que no es una variable local) y el camino de error (`rescue` y el modificador `x rescue y`).
 * Las llamadas de nivel de archivo (`config/routes.rb`) quedan con `desde: null`, también dentro de bloques `do … end`.
 */

/** Llamadas de nivel de clase que traen un módulo: también son bases. */
const MIXINS = new Set(["include", "extend", "prepend"]);
/** Padres de un identificador que lo declaran (no lo evalúan). */
const DECLARAN = new Set([
  "method_parameters",
  "lambda_parameters",
  "block_parameters",
  "optional_parameter",
  "keyword_parameter",
  "splat_parameter",
  "hash_splat_parameter",
  "block_parameter",
  "destructured_parameter",
  "exception_variable",
  "left_assignment_list",
  "destructured_left_assignment",
  "rest_assignment",
  "alias",
  "undef",
]);

/** El último segmento de una constante (`ActiveRecord::Base` → `Base`). */
const corta = (n: Node | null): string | null => (n ? (n.text.split("::").pop()?.trim() ?? null) : null);

/** El texto de un string o un símbolo sin partes dinámicas; si no, null. */
function texto(n: Node | null): string | null {
  if (!n) return null;
  if (n.type === "simple_symbol") return n.text.slice(1);
  if (n.type === "hash_key_symbol") return n.text;
  if (n.type === "string" || n.type === "delimited_symbol") {
    if (hijos(n).some((c) => c.type === "interpolation")) return null;
    return hijos(n)
      .filter((c) => c.type === "string_content" || c.type === "escape_sequence")
      .map((c) => c.text)
      .join("");
  }
  return null;
}

/** `a.b.c`, `@x`, `User`, `Admin::User`, `self` como texto, si es una cadena de nombres sin argumentos; si no, null. */
function nombreDe(n: Node | null): string | null {
  if (!n) return null;
  switch (n.type) {
    case "identifier":
    case "constant":
    case "instance_variable":
    case "class_variable":
    case "global_variable":
    case "self":
    case "scope_resolution":
      return n.text;
    case "call": {
      if (campo(n, "arguments") || campo(n, "block")) return null;
      const r = nombreDe(campo(n, "receiver"));
      const m = campo(n, "method")?.text;
      return r && m ? `${r}.${m}` : null;
    }
  }
  return null;
}

/** La clase de un `X.new(...)` (nombre corto). */
function creada(n: Node | null): string | null {
  if (n?.type !== "call" || campo(n, "method")?.text !== "new") return null;
  const r = campo(n, "receiver");
  return r && (r.type === "constant" || r.type === "scope_resolution") ? corta(r) : null;
}

function valorDe(n: Node): ValorBase {
  if (n.type === "pair") {
    const k = campo(n, "key");
    const v = campo(n, "value");
    return { ...(v ? valorDe(v) : valor(n.text)), clave: texto(k) ?? k?.text ?? "" };
  }
  const lit = texto(n);
  if (lit !== null) return valor(n.text, { literal: lit });
  const nuevo = creada(n);
  if (nuevo) return valor(n.text, { nuevo });
  const nombre = nombreDe(n);
  if (nombre) return valor(n.text, { nombre });
  if (n.type === "hash") {
    const campos: Record<string, ValorBase> = {};
    for (const p of hijos(n).filter((c) => c.type === "pair")) {
      const k = campo(p, "key");
      const v = campo(p, "value");
      const kt = texto(k) ?? k?.text;
      if (kt && v) campos[kt] = valorDe(v);
    }
    return valor(n.text, { campos });
  }
  return valor(n.text);
}

const argsDe = (lista: Node | null): ValorBase[] => hijos(lista).filter((a) => a.type !== "comment").map(valorDe);

function params(n: Node | null): ParametroBase[] {
  const out: ParametroBase[] = [];
  for (const p of hijos(n)) {
    const nombre = p.type === "identifier" ? p.text : (campo(p, "name")?.text ?? null);
    if (nombre) out.push({ nombre });
  }
  return out;
}

/** El nombre que recibe el valor de una llamada: `x = f`, `@x = f`, `self.x = f`, `x ||= f`, `{ k: f }`. */
function asignado(n0: Node): string | null {
  // `x = f rescue g` y `x = (f)`: `x` recibe el valor de `f` (o, si falla, el de `g`).
  let n = n0;
  let p = n.parent;
  while (p && (p.type === "rescue_modifier" || p.type === "parenthesized_statements")) {
    n = p;
    p = p.parent;
  }
  if ((p?.type === "assignment" || p?.type === "operator_assignment") && campo(p, "right")?.id === n.id) {
    const izq = campo(p, "left");
    if (!izq) return null;
    if (izq.type === "call") return campo(izq, "method")?.text ?? null;
    return izq.type === "identifier" || izq.type === "instance_variable" || izq.type === "class_variable" || izq.type === "constant" ? izq.text.replace(/^@+/, "") : null;
  }
  if (p?.type === "pair" && campo(p, "value")?.id === n.id) {
    const k = campo(p, "key");
    return texto(k) ?? k?.text ?? null;
  }
  return null;
}

interface Ambito {
  clase: SimboloBase | null;
  simbolo: string | null;
  /** Variables locales y parámetros vistos hasta acá (en orden de lectura): un identificador suelto que no está es una llamada. */
  locales: Set<string>;
}

export function leerRuby(raiz: Node, ruta: string): BaseArchivo {
  const out = baseVacia(ruta, "ruby");
  out.errores = lineasConError(raiz);

  const visitarTodos = (ns: Array<Node | null>, amb: Ambito, enError: boolean) => {
    for (const c of ns) if (c) visitar(c, amb, enError);
  };
  /** Los identificadores que declara un patrón de parámetros o de asignación múltiple. */
  const declarar = (n: Node | null, amb: Ambito) => {
    if (!n) return;
    if (n.type === "identifier") amb.locales.add(n.text);
    else for (const c of hijos(n)) if (c.type !== "pair") declarar(c.type === "optional_parameter" || c.type === "keyword_parameter" ? campo(c, "name") : c, amb);
  };
  const llamada = (n: Node, amb: Ambito, enError: boolean, receptor: string | null, nombre: string, args: ValorBase[]) => {
    const asignadoA = asignado(n);
    out.llamadas.push({ desde: amb.simbolo, linea: linea(n), fin: fin(n), receptor, nombre, args, ...(enError ? { siFalla: true as const } : {}), texto: corto(n.text), ...(asignadoA ? { asignadoA } : {}) });
  };

  const visitar = (n: Node, amb: Ambito, enError: boolean): void => {
    switch (n.type) {
      case "class":
      case "module": {
        const nombre = corta(campo(n, "name")) ?? "";
        const sup = campo(n, "superclass");
        const bases: string[] = [];
        const s = sup ? corta(hijos(sup)[0] ?? null) : null;
        if (s) bases.push(s);
        const clase: SimboloBase = { nombre, tipo: "clase", linea: linea(n), fin: fin(n), anotaciones: [], campos: [] };
        const cuerpo = hijos(campo(n, "body"));
        for (const c of cuerpo) {
          // Llamadas de nivel de clase sin receptor (DSL): `before_action :x, only: [:create]`, `has_many :posts`, `include M`.
          if (c.type !== "call" || campo(c, "receiver")) continue;
          const m = campo(c, "method")?.text;
          if (!m) continue;
          const args = argsDe(campo(c, "arguments"));
          clase.anotaciones.push({ nombre: m, linea: linea(c), args });
          if (MIXINS.has(m)) for (const a of hijos(campo(c, "arguments"))) if (a.type === "constant" || a.type === "scope_resolution") bases.push(corta(a)!);
        }
        if (bases.length) clase.bases = bases;
        out.simbolos.push(clase);
        visitarTodos(cuerpo, { clase, simbolo: nombre, locales: new Set() }, enError);
        return;
      }
      case "method":
      case "singleton_method": {
        const corto0 = campo(n, "name")?.text ?? "";
        // `def x` dentro de otro método es parte de él; `def self.x` y `def x` en una clase o módulo son `Clase.x`.
        const anidado = amb.simbolo !== null && amb.simbolo !== amb.clase?.nombre;
        const nombre = anidado ? amb.simbolo! : amb.clase ? `${amb.clase.nombre}.${corto0}` : corto0;
        const ps = params(campo(n, "parameters"));
        if (!anidado) out.simbolos.push({ nombre, tipo: amb.clase ? "metodo" : "funcion", linea: linea(n), fin: fin(n), ...(amb.clase ? { clase: amb.clase.nombre } : {}), anotaciones: [], params: ps });
        const locales = new Set([...(anidado ? amb.locales : []), ...ps.map((p) => p.nombre)]);
        const cuerpo: Ambito = { clase: amb.clase, simbolo: nombre, locales };
        // Los valores por defecto de los parámetros también se evalúan.
        for (const p of hijos(campo(n, "parameters"))) visitarTodos([campo(p, "value")], cuerpo, enError);
        visitarTodos(hijos(campo(n, "body")), cuerpo, enError);
        return;
      }
      case "rescue":
        visitarTodos(hijos(n), amb, true);
        return;
      case "rescue_modifier":
        visitarTodos([campo(n, "body")], amb, enError);
        visitarTodos([campo(n, "handler")], amb, true);
        return;
      case "block":
      case "do_block":
      case "lambda": {
        declarar(campo(n, "parameters"), amb);
        visitarTodos(hijos(n).filter((c) => c.id !== campo(n, "parameters")?.id), amb, enError);
        return;
      }
      case "exception_variable":
        declarar(n, amb);
        return;
      case "for": {
        declarar(campo(n, "pattern"), amb);
        visitarTodos([campo(n, "value"), campo(n, "body")], amb, enError);
        return;
      }
      case "assignment":
      case "operator_assignment": {
        const izq = campo(n, "left");
        const der = campo(n, "right");
        visitarTodos([der], amb, enError);
        const nuevo = creada(der);
        if (izq?.type === "instance_variable") {
          if (nuevo && amb.clase) agregarCampo(amb.clase, { nombre: izq.text.slice(1), tipo: nuevo, linea: linea(n) });
        } else if (izq?.type === "identifier") {
          amb.locales.add(izq.text);
          if (nuevo) out.locales.push({ desde: amb.simbolo, nombre: izq.text, tipo: nuevo, linea: linea(n) });
        } else if (izq?.type === "left_assignment_list") declarar(izq, amb);
        else if (izq?.type === "call") {
          // `self.table_name = "x"`, `user.name = x`: un setter, no una llamada; su receptor sí se evalúa.
          const r = campo(izq, "receiver");
          if (r && r.type !== "self") visitarTodos([r], amb, enError);
        } else visitarTodos([izq], amb, enError);
        return;
      }
      case "call": {
        const r = campo(n, "receiver");
        const m = campo(n, "method");
        const lista = campo(n, "arguments");
        const nombre = m?.text;
        if (!r && (nombre === "require" || nombre === "require_relative")) {
          const arg = texto(hijos(lista)[0] ?? null);
          if (arg !== null) {
            const modulo = nombre === "require_relative" ? posix.normalize(posix.join(posix.dirname(ruta), arg)).replace(/\.rb$/, "") : arg;
            out.imports.push({ modulo, nombres: [], linea: linea(n) });
            return;
          }
        }
        // `X.new(...)` no es una llamada (como `new X()` en C#): queda como `nuevo` en un argumento o una local.
        if (nombre && !creada(n)) llamada(n, amb, enError, r ? (nombreDe(r) ?? corto(r.text)) : null, nombre, argsDe(lista));
        visitarTodos([r, lista, campo(n, "block")], amb, enError);
        return;
      }
      case "identifier": {
        // Un identificador suelto que no es una variable local es una llamada a un método propio sin paréntesis.
        const p = n.parent;
        if (p && DECLARAN.has(p.type)) return;
        if (!amb.locales.has(n.text)) llamada(n, amb, enError, null, n.text, []);
        return;
      }
    }
    visitarTodos(hijos(n), amb, enError);
  };
  visitarTodos(hijos(raiz), { clase: null, simbolo: null, locales: new Set() }, false);
  return out;
}

function agregarCampo(clase: SimboloBase, c: CampoBase) {
  const campos = (clase.campos ??= []);
  if (!campos.some((x) => x.nombre === c.nombre)) campos.push(c);
}
