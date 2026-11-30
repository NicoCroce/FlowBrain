import type { Node } from "web-tree-sitter";
import { campo, corto, fin, hijo, hijos, linea, lineasConError, tipoBase, tipoUtil, valor } from "./comun.js";
import { baseVacia, type AnotacionBase, type BaseArchivo, type CampoBase, type ParametroBase, type SimboloBase, type ValorBase } from "./tipos.js";

/**
 * Base de C#: clases, records, structs e interfaces (con bases y atributos), métodos con parámetros tipados, `using`
 * (namespace entero o alias), el namespace del archivo, campos (fields, propiedades, parámetros del constructor que se
 * guardan en un field y primary constructors), locales con tipo, llamadas con receptor y argumentos y el camino de
 * error (`catch`). Los constructores no son símbolos: lo que llaman es de la clase. Un `new X()` no es una llamada.
 */

const CLASES = new Set(["class_declaration", "record_declaration", "record_struct_declaration", "struct_declaration", "interface_declaration"]);

/** `a.b.c`, `this.x`, `base.x` como texto, si es una cadena de nombres; si no, null. */
function nombreDe(n: Node | null): string | null {
  if (!n) return null;
  switch (n.type) {
    case "identifier":
      return n.text;
    case "this":
    case "base":
      return n.type;
    case "generic_name":
      return hijo(n, "identifier")?.text ?? null;
    case "qualified_name":
      return n.text.replace(/\s+/g, "");
    case "member_access_expression": {
      const o = nombreDe(campo(n, "expression"));
      const a = nombreDe(campo(n, "name"));
      return o && a ? `${o}.${a}` : null;
    }
  }
  return null;
}

/** El texto de un string sin partes dinámicas (normal, verbatim `@"…"`, raw `"""…"""` o `$"…"` sin huecos); si no, null. */
function texto(n: Node | null): string | null {
  if (!n) return null;
  switch (n.type) {
    case "string_literal":
      return hijos(n)
        .filter((c) => c.type === "string_literal_content" || c.type === "escape_sequence")
        .map((c) => c.text)
        .join("");
    case "verbatim_string_literal":
      return n.text.replace(/^@"|"$/g, "").replace(/""/g, '"');
    case "raw_string_literal": {
      const c = hijo(n, "raw_string_content");
      return c ? c.text : n.text.replace(/^"{3,}|"{3,}$/g, "");
    }
    case "interpolated_string_expression":
      if (hijos(n).some((c) => c.type === "interpolation")) return null;
      return hijos(n)
        .filter((c) => c.type === "string_content" || c.type === "escape_sequence")
        .map((c) => c.text)
        .join("");
  }
  return null;
}

/** La clase de un `new X(...)` (nombre corto); `new()` no dice cuál. */
const creada = (n: Node | null): string | null => (n?.type === "object_creation_expression" ? tipoBase(campo(n, "type")?.text ?? "") || null : null);

function valorDe(n: Node): ValorBase {
  const lit = texto(n);
  if (lit !== null) return valor(n.text, { literal: lit });
  const nuevo = creada(n);
  if (nuevo) return valor(n.text, { nuevo });
  const nombre = nombreDe(n);
  if (nombre) return valor(n.text, { nombre });
  return valor(n.text);
}

/** Un argumento (`x`, `name: x`) o un argumento de atributo (`"x"`, `Roles = "Admin"`). */
function argumento(a: Node): ValorBase {
  const nm = campo(a, "name");
  const v = hijos(a).filter((c) => c.id !== nm?.id).pop();
  const base = v ? valorDe(v) : valor(a.text);
  return nm ? { ...base, clave: nm.text } : base;
}

const argsDe = (lista: Node | null): ValorBase[] => hijos(lista).filter((a) => a.type === "argument" || a.type === "attribute_argument").map(argumento);

function atributos(n: Node): AnotacionBase[] {
  const out: AnotacionBase[] = [];
  for (const l of hijos(n).filter((c) => c.type === "attribute_list")) {
    for (const a of hijos(l).filter((c) => c.type === "attribute")) {
      out.push({ nombre: campo(a, "name")?.text ?? corto(a.text), linea: linea(a), args: argsDe(hijo(a, "attribute_argument_list")) });
    }
  }
  return out;
}

function params(n: Node | null): ParametroBase[] {
  return hijos(n)
    .filter((p) => p.type === "parameter")
    .map((p) => {
      const t = campo(p, "type");
      return { nombre: campo(p, "name")?.text ?? "", ...(t ? { tipo: t.text } : {}) };
    })
    .filter((p) => p.nombre);
}

function baseDe(b: Node): string | null {
  if (b.type === "primary_constructor_base_type") {
    const t = campo(b, "type") ?? hijos(b)[0];
    return t ? baseDe(t) : null;
  }
  if (b.type === "argument_list") return null;
  return tipoBase(b.text) || null;
}

/** El nombre que recibe el valor de una llamada: `var x = f()`, `x = f()`, `this.x = f()`, `{ K = f() }`. */
function asignado(n: Node): string | null {
  let h = n;
  let p = n.parent;
  while (p && (p.type === "await_expression" || p.type === "parenthesized_expression" || p.type === "equals_value_clause")) {
    h = p;
    p = p.parent;
  }
  if (p?.type === "variable_declarator") return campo(p, "name")?.text ?? null;
  if (p?.type === "assignment_expression" && campo(p, "right")?.id === h.id) {
    const izq = nombreDe(campo(p, "left"));
    return izq ? izq.split(".").pop()! : null;
  }
  return null;
}

interface Ambito {
  clase: SimboloBase | null;
  simbolo: string | null;
  /** Parámetros con tipo del método o del constructor. */
  params: Map<string, string>;
  /** En un constructor: `_x = x` guarda un parámetro en un campo. */
  ctor: boolean;
}

export function leerCsharp(raiz: Node, ruta: string): BaseArchivo {
  const out = baseVacia(ruta, "csharp");
  out.errores = lineasConError(raiz);

  const visitarTodos = (ns: Node[], amb: Ambito, enError: boolean) => {
    for (const c of ns) visitar(c, amb, enError);
  };

  const visitar = (n: Node, amb: Ambito, enError: boolean): void => {
    if (CLASES.has(n.type)) {
      const nombre = campo(n, "name")?.text ?? "";
      const bases = hijos(hijo(n, "base_list"))
        .map(baseDe)
        .filter((b): b is string => !!b);
      // Primary constructor (C# 12) o record posicional: sus parámetros son campos de la clase.
      const ps = params(hijo(n, "parameter_list"));
      const clase: SimboloBase = { nombre, tipo: n.type === "interface_declaration" ? "interfaz" : "clase", linea: linea(n), fin: fin(n), ...(bases.length ? { bases } : {}), anotaciones: atributos(n), campos: [] };
      for (const p of ps) if (p.tipo) agregarCampo(clase, { nombre: p.nombre, tipo: tipoUtil(p.tipo), linea: linea(n) });
      out.simbolos.push(clase);
      visitarTodos(hijos(campo(n, "body") ?? hijo(n, "declaration_list")), { clase, simbolo: nombre, params: new Map(), ctor: false }, enError);
      return;
    }
    switch (n.type) {
      case "using_directive": {
        const alias = campo(n, "name");
        const m = hijos(n).find((c) => c.id !== alias?.id && (c.type === "qualified_name" || c.type === "identifier" || c.type === "generic_name"));
        if (!m) return;
        const modulo = m.text.replace(/\s+/g, "");
        out.imports.push(alias ? { modulo, nombres: [], alias: alias.text, linea: linea(n) } : { modulo, nombres: [], todo: true, linea: linea(n) });
        return;
      }
      case "file_scoped_namespace_declaration":
      case "namespace_declaration": {
        const ns = campo(n, "name")?.text.replace(/\s+/g, "");
        if (ns && out.modulo === undefined) out.modulo = ns;
        visitarTodos(hijos(campo(n, "body")), amb, enError);
        return;
      }
      case "method_declaration": {
        const corto0 = campo(n, "name")?.text ?? "";
        const nombre = amb.clase ? `${amb.clase.nombre}.${corto0}` : corto0;
        const ps = params(campo(n, "parameters"));
        out.simbolos.push({ nombre, tipo: amb.clase ? "metodo" : "funcion", linea: linea(n), fin: fin(n), ...(amb.clase ? { clase: amb.clase.nombre } : {}), anotaciones: atributos(n), params: ps });
        const mapa = new Map(ps.filter((p) => p.tipo).map((p) => [p.nombre, p.tipo!] as [string, string]));
        visitarTodos(hijos(n).filter((c) => c.type !== "attribute_list"), { clase: amb.clase, simbolo: nombre, params: mapa, ctor: false }, enError);
        return;
      }
      case "constructor_declaration": {
        // No es un símbolo: lo que llama es de la clase, y sus parámetros guardados en un field dan el tipo del field.
        const ps = params(campo(n, "parameters"));
        const mapa = new Map(ps.filter((p) => p.tipo).map((p) => [p.nombre, p.tipo!] as [string, string]));
        visitarTodos(hijos(n).filter((c) => c.type !== "attribute_list"), { clase: amb.clase, simbolo: amb.clase?.nombre ?? amb.simbolo, params: mapa, ctor: true }, enError);
        return;
      }
      case "field_declaration": {
        const vd = hijo(n, "variable_declaration");
        const t = campo(vd, "type")?.text;
        for (const d of hijos(vd).filter((c) => c.type === "variable_declarator")) {
          const nombre = campo(d, "name");
          const v = hijos(d).filter((c) => c.id !== nombre?.id);
          const tipo = t && t !== "var" ? t : creada(v[v.length - 1] ?? null);
          if (amb.clase && nombre && tipo) agregarCampo(amb.clase, { nombre: nombre.text, tipo: tipoUtil(tipo), linea: linea(n) });
          visitarTodos(v, amb, enError);
        }
        return;
      }
      case "property_declaration": {
        const nombre = campo(n, "name")?.text;
        const t = campo(n, "type")?.text;
        if (amb.clase && nombre && t) agregarCampo(amb.clase, { nombre, tipo: tipoUtil(t), linea: linea(n) });
        visitarTodos(hijos(n).filter((c) => c.type !== "attribute_list" && c.id !== campo(n, "type")?.id), amb, enError);
        return;
      }
      case "variable_declaration": {
        // Local con tipo escrito (`X x = …`) o creada (`var x = new X()`).
        const t = campo(n, "type");
        for (const d of hijos(n).filter((c) => c.type === "variable_declarator")) {
          const nombre = campo(d, "name")?.text;
          const v = hijos(d).filter((c) => c.type !== "identifier" || c.id !== campo(d, "name")?.id);
          const tipo = t && t.type !== "implicit_type" && t.text !== "var" ? tipoUtil(t.text) : creada(v[v.length - 1] ?? null);
          if (nombre && tipo) out.locales.push({ desde: amb.simbolo, nombre, tipo, linea: linea(d) });
        }
        break;
      }
      case "assignment_expression": {
        // En un constructor: `_repo = repo`, `this._repo = repo ?? throw …`, `_x = new X()`; en cualquier lugar, `this.x = new X()`.
        const izq = campo(n, "left");
        const izqNombre = nombreDe(izq);
        const partes = izqNombre?.split(".") ?? [];
        const esCampo = partes.length === 1 ? amb.ctor : partes.length === 2 && partes[0] === "this";
        if (amb.clase && esCampo) {
          let der = campo(n, "right");
          if (der?.type === "binary_expression") der = campo(der, "left");
          const tipo = creada(der) ?? (der?.type === "identifier" ? amb.params.get(der.text) : undefined);
          if (tipo) agregarCampo(amb.clase, { nombre: partes[partes.length - 1]!, tipo: tipoUtil(tipo), linea: linea(n) });
        }
        break;
      }
      case "catch_clause":
        visitarTodos(hijos(n), amb, true);
        return;
      case "invocation_expression": {
        const f = campo(n, "function");
        let receptor: string | null = null;
        let nombre: string | null = null;
        if (f?.type === "identifier" || f?.type === "generic_name") nombre = nombreDe(f);
        else if (f?.type === "member_access_expression") {
          nombre = nombreDe(campo(f, "name"));
          const o = campo(f, "expression");
          receptor = o ? (nombreDe(o) ?? corto(o.text)) : null;
        } else if (f?.type === "member_binding_expression") {
          // `a?.B()`: el receptor es la condición del acceso condicional.
          nombre = nombreDe(campo(f, "name"));
          let p = n.parent;
          while (p && p.type !== "conditional_access_expression") p = p.parent;
          const c = p ? (campo(p, "condition") ?? hijos(p)[0] ?? null) : null;
          receptor = c ? (nombreDe(c) ?? corto(c.text)) : null;
        }
        const asignadoA = asignado(n);
        if (nombre)
          out.llamadas.push({ desde: amb.simbolo, linea: linea(n), fin: fin(n), receptor, nombre, args: argsDe(campo(n, "arguments")), ...(enError ? { siFalla: true as const } : {}), texto: corto(n.text), ...(asignadoA ? { asignadoA } : {}) });
        break;
      }
    }
    visitarTodos(hijos(n), amb, enError);
  };
  visitarTodos(hijos(raiz), { clase: null, simbolo: null, params: new Map(), ctor: false }, false);
  return out;
}

function agregarCampo(clase: SimboloBase, c: CampoBase) {
  const campos = (clase.campos ??= []);
  if (!campos.some((x) => x.nombre === c.nombre)) campos.push(c);
}
