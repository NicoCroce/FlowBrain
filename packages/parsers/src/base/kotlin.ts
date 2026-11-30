import type { Node } from "web-tree-sitter";
import { campo, corto, fin, hijo, hijos, linea, lineasConError, tipoBase, tipoUtil, valor } from "./comun.js";
import { baseVacia, type AnotacionBase, type BaseArchivo, type CampoBase, type LlamadaBase, type ParametroBase, type SimboloBase, type ValorBase } from "./tipos.js";

/**
 * Base de Kotlin (gramática `@tree-sitter-grammars/tree-sitter-kotlin` 1.1.0): clases, interfaces, `object`, enums y
 * data classes (con sus supertipos y anotaciones con argumentos), funciones top-level, métodos (los del
 * `companion object` son de la clase), parámetros tipados, campos (propiedades con tipo o creadas con `X()` y
 * parámetros `val`/`var` del constructor primario), imports (`.*` y `as`), el paquete, llamadas con receptor y
 * argumentos (con nombre), locales (`val x = X()`, `val x: X = ...`, `for (u: User in ...)`) y el camino de error
 * (el bloque de un `catch`, la lambda de `.onFailure { }` y la de `runCatching { }.getOrElse { }` / `.recover { }`).
 *
 * Lo que no es símbolo: constructores secundarios, bloques `init`, funciones locales, lambdas y los métodos de un
 * `object : X { }` anónimo (lo que llaman es del símbolo que los contiene). `X(...)` con mayúscula inicial es un
 * constructor: no se registra como llamada, es un valor `nuevo` y, si se asigna, una local o un campo.
 *
 * La gramática es sensible a los saltos de línea: una clase anotada con argumentos y cuerpo en una sola línea
 * (`@A("x") class B { ... }`) o un `companion object { ... }` en una sola línea pueden quedar como `ERROR`; esas líneas
 * quedan en `errores` (lectura parcial). Lo que tree-sitter no sabe de Kotlin (tipos inferidos, extensiones,
 * receptores implícitos de `with`/`apply`/`let`) no se deduce.
 */

const STRINGS = new Set(["string_literal", "multiline_string_literal"]);

/** El contenido de un string sin interpolación (`"$x"` o `"${x}"`); null si no es un string o tiene partes dinámicas. */
function texto(n: Node | null): string | null {
  if (!n || !STRINGS.has(n.type)) return null;
  const partes = hijos(n);
  if (partes.some((c) => c.type === "interpolation")) return null;
  const s = partes
    .filter((c) => c.type === "string_content" || c.type === "escape_sequence" || c.type === "character_escape_seq")
    .map((c) => c.text)
    .join("");
  // `$id` llega como contenido suelto (`$` + `id`).
  return /\$[A-Za-z_{]/.test(s) ? null : s;
}

/** `a.b.c`, `this.repo` como texto, si es una cadena de identificadores; si no, null. */
function nombreDe(n: Node | null): string | null {
  if (!n) return null;
  if (n.type === "identifier" || n.type === "simple_identifier" || n.type === "type_identifier") return n.text;
  if (n.type === "this_expression") return "this";
  if (n.type === "super_expression") return "super";
  if (n.type === "navigation_expression") {
    const [o, a] = [hijos(n)[0] ?? null, ultimoId(n)];
    const on = nombreDe(o);
    return on && a ? `${on}.${a}` : null;
  }
  if (n.type === "qualified_identifier" || n.type === "user_type") return hijos(n).every((c) => c.type === "identifier") ? n.text.replace(/\s+/g, "") : null;
  return null;
}

/** El identificador de la derecha de una navegación (`a.b` → `b`). */
function ultimoId(n: Node): string | null {
  const hs = hijos(n);
  const u = hs[hs.length - 1];
  if (!u || hs.length < 2) return null;
  if (u.type === "identifier" || u.type === "simple_identifier") return u.text;
  if (u.type === "navigation_suffix") return hijos(u).find((c) => c.type === "identifier" || c.type === "simple_identifier")?.text ?? null;
  return null;
}

/** Lo que se llama en un `call_expression`: receptor y nombre. */
function llamado(n: Node): { receptor: string | null; nombre: string } | null {
  const f = hijos(n)[0];
  if (!f) return null;
  if (f.type === "identifier" || f.type === "simple_identifier") return { receptor: null, nombre: f.text };
  if (f.type === "navigation_expression") {
    const nombre = ultimoId(f);
    const o = hijos(f)[0];
    if (!nombre || !o) return null;
    return { receptor: nombreDe(o) ?? corto(o.text), nombre };
  }
  return null;
}

/** La clase que crea `X(...)` o `pkg.X(...)` (mayúscula inicial). */
function creada(n: Node | null): string | null {
  if (n?.type !== "call_expression") return null;
  const l = llamado(n);
  return l && /^[A-Z]/.test(l.nombre) ? l.nombre : null;
}

function valorDe(n: Node): ValorBase {
  if (n.type === "value_argument") {
    const hs = hijos(n);
    const conNombre = n.children.some((c) => c?.type === "=") && hs.length >= 2;
    const v = hs[hs.length - 1];
    const base = v ? valorDe(v) : valor(n.text);
    return conNombre ? { ...base, clave: hs[0]!.text } : base;
  }
  // `["/users"]`: un arreglo de un solo string (lo que Kotlin exige en `value = [...]` de una anotación) vale como ese valor.
  const unico = n.type === "collection_literal" && hijos(n).length === 1 ? hijos(n)[0]! : n;
  const lit = texto(unico);
  if (lit !== null) return valor(n.text, { literal: lit });
  const nuevo = creada(unico);
  if (nuevo) return valor(n.text, { nuevo });
  const nombre = nombreDe(unico);
  if (nombre) return valor(n.text, { nombre });
  return valor(n.text);
}

const argsDe = (lista: Node | null): ValorBase[] => hijos(lista).filter((a) => a.type === "value_argument").map(valorDe);

function anotaciones(n: Node): AnotacionBase[] {
  return hijos(hijo(n, "modifiers"))
    .filter((a) => a.type === "annotation")
    .map((a) => {
      const inv = hijo(a, "constructor_invocation");
      const tipo = inv ? hijo(inv, "user_type") : hijo(a, "user_type");
      return { nombre: tipo ? (nombreDe(tipo) ?? tipoBase(tipo.text)) : corto(a.text.replace(/^@/, "")), linea: linea(a), args: inv ? argsDe(hijo(inv, "value_arguments")) : [] };
    });
}

const TIPOS = new Set(["user_type", "nullable_type", "function_type", "parenthesized_type", "type_identifier"]);
const tipoDe = (n: Node | null): Node | null => hijos(n).find((c) => TIPOS.has(c.type)) ?? null;

function params(n: Node | null): ParametroBase[] {
  const out: ParametroBase[] = [];
  for (const p of hijos(n).filter((c) => c.type === "parameter" || c.type === "class_parameter")) {
    const nombre = hijo(p, "identifier", "simple_identifier")?.text;
    const t = tipoDe(p)?.text;
    if (nombre) out.push({ nombre, ...(t ? { tipo: t } : {}) });
  }
  return out;
}

/** Supertipos de una clase (`: B(), C, D<E>`), nombre corto sin genéricos. */
function bases(n: Node): string[] {
  const out: string[] = [];
  for (const d of hijos(hijo(n, "delegation_specifiers"))) {
    const t = d.type === "delegation_specifier" ? hijos(d)[0] : d;
    const u = t?.type === "constructor_invocation" || t?.type === "explicit_delegation" ? hijo(t, "user_type") : t;
    if (u && TIPOS.has(u.type)) out.push(tipoBase(u.text));
  }
  return out;
}

/** A qué nombre se asigna lo que devuelve: `val x = f()` → `x`, `this.x = f()` / `x = f()` → `x`. */
function asignado(n: Node): string | null {
  const p = n.parent;
  if (p?.type === "property_declaration" && hijos(p).some((c) => c.id === n.id)) return hijo(hijo(p, "variable_declaration"), "identifier", "simple_identifier")?.text ?? null;
  if (p?.type === "assignment" && campo(p, "right")?.id === n.id) {
    const izq = nombreDe(campo(p, "left"));
    return izq ? izq.split(".").pop()! : null;
  }
  return null;
}

/** Una llamada cuyas lambdas corren solo si falla lo anterior: `.onFailure { }`, `runCatching { }.getOrElse { }`. */
function manejaError(n: Node, l: { receptor: string | null; nombre: string } | null): boolean {
  if (!l || l.receptor === null) return false;
  if (l.nombre === "onFailure" || l.nombre === "onErrorResume" || l.nombre === "onErrorReturn") return true;
  if (/^(getOrElse|recover|recoverCatching)$/.test(l.nombre)) return /\brunCatching\b|\bResult\b/.test(hijos(n)[0]?.text ?? "");
  return false;
}

interface Ambito {
  clase: SimboloBase | null;
  /** Símbolo al que pertenecen las llamadas: la función, o la clase en `init`, constructores y propiedades. */
  simbolo: string | null;
  /** Dentro de una función o un `object` anónimo: las funciones de adentro son parte del símbolo. */
  dentro: boolean;
}

export function leerKotlin(raiz: Node, ruta: string): BaseArchivo {
  const out = baseVacia(ruta, "kotlin");
  out.errores = lineasConError(raiz);

  const local = (desde: string | null, nombre: string, tipo: string, n: Node) => out.locales.push({ desde, nombre, tipo: tipoUtil(tipo), linea: linea(n) });

  const visitar = (n: Node, amb: Ambito, enError: boolean) => {
    switch (n.type) {
      case "package_header": {
        const id = hijo(n, "qualified_identifier", "identifier");
        if (id) out.modulo = id.text.replace(/\s+/g, "");
        return;
      }
      case "import_header":
      case "import": {
        const id = hijo(n, "qualified_identifier", "identifier");
        if (!id) return;
        const todo = n.children.some((c) => c?.type === "*" || c?.type === "wildcard_import");
        const alias = n.children.some((c) => c?.type === "as") ? hijos(n).filter((c) => c.id !== id.id).find((c) => c.type === "identifier" || c.type === "import_alias")?.text.replace(/^as\s+/, "") : undefined;
        out.imports.push({ modulo: id.text.replace(/\s+/g, ""), nombres: [], ...(alias ? { alias } : {}), ...(todo ? { todo: true as const } : {}), linea: linea(n) });
        return;
      }
      case "class_declaration":
      case "object_declaration": {
        const nombre = campo(n, "name")?.text ?? hijo(n, "identifier", "type_identifier")?.text ?? "";
        const bs = bases(n);
        const interfaz = n.children.some((c) => c?.type === "interface");
        const clase: SimboloBase = { nombre, tipo: interfaz ? "interfaz" : "clase", linea: linea(n), fin: fin(n), ...(bs.length ? { bases: bs } : {}), anotaciones: anotaciones(n), campos: [] };
        out.simbolos.push(clase);
        const amb2: Ambito = { clase, simbolo: nombre, dentro: false };
        // Constructor primario: `val`/`var` son campos; los demás parámetros, locales de la clase (los usa `init`).
        for (const p of hijos(hijo(hijo(n, "primary_constructor"), "class_parameters")).filter((c) => c.type === "class_parameter")) {
          const id = hijo(p, "identifier", "simple_identifier")?.text;
          const t = tipoDe(p)?.text;
          if (!id || !t) continue;
          if (p.children.some((c) => c?.type === "val" || c?.type === "var")) agregarCampo(clase, { nombre: id, tipo: tipoUtil(t), linea: linea(p) });
          else local(nombre, id, t, p);
        }
        for (const c of hijos(n)) if (c.type === "class_body" || c.type === "enum_class_body") for (const m of hijos(c)) visitar(m, amb2, false);
        return;
      }
      case "companion_object": {
        // Lo de un companion es de la clase: `A.make()` se resuelve contra `A`.
        for (const c of hijos(hijo(n, "class_body"))) visitar(c, amb, enError);
        return;
      }
      case "object_literal": {
        // `object : Runnable { override fun run() { … } }`: sus funciones son del símbolo que lo crea.
        for (const c of hijos(n)) visitar(c, { ...amb, dentro: true }, enError);
        return;
      }
      case "function_declaration": {
        const corto0 = campo(n, "name")?.text ?? hijo(n, "identifier", "simple_identifier")?.text ?? "";
        if (amb.dentro) break;
        const enClase = amb.clase !== null && amb.simbolo === amb.clase.nombre;
        const nombre = enClase ? `${amb.clase!.nombre}.${corto0}` : corto0;
        const ps = params(hijo(n, "function_value_parameters"));
        out.simbolos.push({ nombre, tipo: enClase ? "metodo" : "funcion", linea: linea(n), fin: fin(n), ...(enClase ? { clase: amb.clase!.nombre } : {}), anotaciones: anotaciones(n), params: ps });
        const cuerpo = hijo(n, "function_body");
        if (cuerpo) visitar(cuerpo, { clase: amb.clase, simbolo: nombre, dentro: true }, false);
        return;
      }
      case "secondary_constructor": {
        for (const p of params(hijo(n, "function_value_parameters"))) if (p.tipo) local(amb.simbolo, p.nombre, p.tipo, n);
        break;
      }
      case "property_declaration": {
        const v = hijo(n, "variable_declaration");
        const id = hijo(v, "identifier", "simple_identifier")?.text;
        const t = tipoDe(v)?.text;
        const valorN = hijos(n).find((c) => c.type === "call_expression") ?? null;
        // Lo que se crea es más exacto que lo declarado (`val n: Notifier = EmailNotifier()`).
        const tipo = creada(valorN) ?? t;
        if (id && tipo) {
          if (amb.clase && amb.simbolo === amb.clase.nombre && !amb.dentro) agregarCampo(amb.clase, { nombre: id, tipo: tipoUtil(tipo), linea: linea(n) });
          else local(amb.simbolo, id, tipo, n);
        }
        break;
      }
      case "for_statement": {
        const v = hijo(n, "variable_declaration");
        const id = hijo(v, "identifier", "simple_identifier")?.text;
        const t = tipoDe(v)?.text;
        if (id && t) local(amb.simbolo, id, t, n);
        break;
      }
      case "catch_block":
        for (const c of hijos(n)) visitar(c, amb, true);
        return;
      case "call_expression": {
        const l = llamado(n);
        if (l && !/^[A-Z]/.test(l.nombre)) {
          const asignadoA = asignado(n);
          const ll: LlamadaBase = { desde: amb.simbolo, linea: linea(n), fin: fin(n), receptor: l.receptor, nombre: l.nombre, args: argsDe(hijo(n, "value_arguments")), ...(enError ? { siFalla: true as const } : {}), texto: corto(n.text), ...(asignadoA ? { asignadoA } : {}) };
          out.llamadas.push(ll);
        }
        const error = manejaError(n, l);
        for (const c of hijos(n)) visitar(c, amb, enError || (error && c.type === "annotated_lambda"));
        return;
      }
    }
    for (const c of hijos(n)) visitar(c, amb, enError);
  };
  for (const c of hijos(raiz)) visitar(c, { clase: null, simbolo: null, dentro: false }, false);
  return out;
}

function agregarCampo(clase: SimboloBase, c: CampoBase) {
  const campos = (clase.campos ??= []);
  if (!campos.some((x) => x.nombre === c.nombre)) campos.push(c);
}
