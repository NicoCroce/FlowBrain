import type { Node } from "web-tree-sitter";
import { campo, corto, fin, hijo, hijos, linea, lineasConError, tipoBase, tipoUtil, valor } from "./comun.js";
import { baseVacia, type AnotacionBase, type BaseArchivo, type CampoBase, type LlamadaBase, type ParametroBase, type SimboloBase, type ValorBase } from "./tipos.js";

/**
 * Base de Java: clases, interfaces, enums y records (con extends/implements y anotaciones con sus argumentos), métodos
 * con parámetros tipados, campos declarados (y los componentes de un record), imports (`.*` y `import static`),
 * el paquete, llamadas (`method_invocation`) con receptor y argumentos, locales (`var x = new X()`, `X x = ...`) y el
 * camino de error (el bloque de un `catch`).
 *
 * Lo que no es símbolo: los constructores (lo que llaman pertenece a la clase), los métodos de una clase anónima y las
 * lambdas (lo que llaman pertenece al método que las contiene). `new X(...)` no es una llamada: es un valor `nuevo` y,
 * si se asigna, una local o un campo. Las referencias a método (`Repo::find`) no se leen como llamadas.
 */

/** El contenido de un string sin partes dinámicas; null si no es un string o es una plantilla. */
function texto(n: Node | null): string | null {
  if (!n || n.type !== "string_literal") return null;
  if (hijos(n).some((c) => c.type === "string_interpolation" || c.type === "template_expression")) return null;
  return hijos(n)
    .filter((c) => c.type === "string_fragment" || c.type === "multiline_string_fragment" || c.type === "escape_sequence")
    .map((c) => c.text)
    .join("");
}

/** `a.b.c`, `this.repo` como texto, si es una cadena de identificadores; si no, null. */
function nombreDe(n: Node | null): string | null {
  if (!n) return null;
  if (n.type === "identifier" || n.type === "type_identifier") return n.text;
  if (n.type === "this") return "this";
  if (n.type === "super") return "super";
  if (n.type === "field_access") {
    const o = nombreDe(campo(n, "object"));
    const f = campo(n, "field")?.text;
    return o && f ? `${o}.${f}` : null;
  }
  if (n.type === "scoped_identifier") {
    const s = nombreDe(campo(n, "scope"));
    const f = campo(n, "name")?.text;
    return s && f ? `${s}.${f}` : null;
  }
  return null;
}

/** La clase de un `new X(...)` (nombre corto, sin genéricos). */
const creada = (n: Node | null): string | null => (n?.type === "object_creation_expression" ? tipoBase(campo(n, "type")?.text ?? "") || null : null);

function valorDe(n: Node): ValorBase {
  if (n.type === "element_value_pair") {
    const v = campo(n, "value");
    return { ...(v ? valorDe(v) : valor(n.text)), clave: campo(n, "key")?.text ?? "" };
  }
  // `{"/users"}`: un arreglo de un solo string en una anotación vale como ese valor.
  const unico = n.type === "element_value_array_initializer" && hijos(n).length === 1 ? hijos(n)[0]! : n;
  const lit = texto(unico);
  if (lit !== null) return valor(n.text, { literal: lit });
  const nuevo = creada(unico);
  if (nuevo) return valor(n.text, { nuevo });
  const nombre = nombreDe(unico);
  if (nombre) return valor(n.text, { nombre });
  return valor(n.text);
}

const argsDe = (lista: Node | null): ValorBase[] => hijos(lista).filter((a) => a.type !== "line_comment" && a.type !== "block_comment").map(valorDe);

/** Las anotaciones de una declaración (`@GetMapping("/{id}")`, `@RequestMapping(value = "/x", method = GET)`). */
function anotaciones(n: Node): AnotacionBase[] {
  const mods = hijo(n, "modifiers");
  return hijos(mods)
    .filter((a) => a.type === "annotation" || a.type === "marker_annotation")
    .map((a) => ({ nombre: nombreDe(campo(a, "name")) ?? corto(campo(a, "name")?.text ?? ""), linea: linea(a), args: a.type === "annotation" ? argsDe(campo(a, "arguments")) : [] }));
}

function params(n: Node | null): ParametroBase[] {
  const out: ParametroBase[] = [];
  for (const p of hijos(n)) {
    if (p.type === "formal_parameter") {
      const nombre = campo(p, "name")?.text;
      const t = campo(p, "type")?.text;
      if (nombre) out.push({ nombre, ...(t ? { tipo: t } : {}) });
    } else if (p.type === "spread_parameter") {
      // `String... xs`: el tipo es el primer tipo, el nombre el del declarador.
      const t = hijos(p).find((c) => c.type !== "modifiers" && c.type !== "variable_declarator");
      const nombre = campo(hijo(p, "variable_declarator"), "name")?.text;
      if (nombre) out.push({ nombre, ...(t ? { tipo: `${t.text}[]` } : {}) });
    }
  }
  return out;
}

/** Nombres cortos de los tipos de una lista (`extends B<T>`, `implements C, D<E>`). */
const tiposDe = (n: Node | null): string[] => {
  if (!n) return [];
  if (n.type === "type_identifier" || n.type === "generic_type" || n.type === "scoped_type_identifier") return [tipoBase(n.text)];
  return hijos(n).flatMap(tiposDe);
};

/** A qué nombre se asigna lo que devuelve la llamada: `var x = f()` / `X x = f()` → `x`, `this.x = f()` / `x = f()` → `x`. */
function asignado(n: Node): string | null {
  const p = n.parent;
  if (p?.type === "variable_declarator" && campo(p, "value")?.id === n.id) return campo(p, "name")?.text ?? null;
  if (p?.type === "assignment_expression" && campo(p, "right")?.id === n.id) {
    const izq = nombreDe(campo(p, "left"));
    return izq ? izq.split(".").pop()! : null;
  }
  return null;
}

interface Ambito {
  clase: SimboloBase | null;
  /** Símbolo al que pertenecen las llamadas: el método, o la clase en constructores, inicializadores y campos. */
  simbolo: string | null;
  /** Dentro de una clase anónima: sus métodos son parte del que la contiene. */
  anonima: boolean;
}

export function leerJava(raiz: Node, ruta: string): BaseArchivo {
  const out = baseVacia(ruta, "java");
  out.errores = lineasConError(raiz);

  const local = (desde: string | null, nombre: string, tipo: string, n: Node) => out.locales.push({ desde, nombre, tipo: tipoUtil(tipo), linea: linea(n) });

  const visitar = (n: Node, amb: Ambito, enError: boolean) => {
    switch (n.type) {
      case "package_declaration": {
        const id = hijos(n).find((c) => c.type === "scoped_identifier" || c.type === "identifier");
        if (id) out.modulo = id.text;
        return;
      }
      case "import_declaration": {
        const id = hijos(n).find((c) => c.type === "scoped_identifier" || c.type === "identifier");
        if (!id) return;
        const todo = hijos(n).some((c) => c.type === "asterisk");
        const estatico = n.children.some((c) => c?.type === "static");
        if (estatico) {
          // `import static a.b.C.m;` y `import static a.b.C.*;` traen miembros de la clase `a.b.C`: el import es de la clase.
          const partes = id.text.split(".");
          const clase = todo ? id.text : partes.slice(0, -1).join(".");
          out.imports.push({ modulo: clase, nombres: todo ? [] : [{ nombre: partes[partes.length - 1]!, alias: partes[partes.length - 1]! }], linea: linea(n) });
        } else out.imports.push({ modulo: id.text, nombres: [], ...(todo ? { todo: true as const } : {}), linea: linea(n) });
        return;
      }
      case "class_declaration":
      case "interface_declaration":
      case "enum_declaration":
      case "record_declaration":
      case "annotation_type_declaration": {
        const nombre = campo(n, "name")?.text ?? "";
        const bases = [...tiposDe(campo(n, "superclass")), ...tiposDe(campo(n, "interfaces")), ...tiposDe(hijo(n, "extends_interfaces"))];
        const clase: SimboloBase = {
          nombre,
          tipo: n.type === "interface_declaration" || n.type === "annotation_type_declaration" ? "interfaz" : "clase",
          linea: linea(n),
          fin: fin(n),
          ...(bases.length ? { bases } : {}),
          anotaciones: anotaciones(n),
          campos: [],
        };
        out.simbolos.push(clase);
        // Un record declara sus campos en la cabecera.
        if (n.type === "record_declaration") for (const p of params(campo(n, "parameters"))) if (p.tipo) agregarCampo(clase, { nombre: p.nombre, tipo: tipoUtil(p.tipo), linea: linea(n) });
        const cuerpo = campo(n, "body");
        const amb2: Ambito = { clase, simbolo: nombre, anonima: false };
        for (const c of hijos(cuerpo)) {
          // Las declaraciones de un enum después de sus constantes.
          if (c.type === "enum_body_declarations") for (const d of hijos(c)) visitar(d, amb2, false);
          else visitar(c, amb2, false);
        }
        return;
      }
      case "method_declaration": {
        if (amb.anonima || !amb.clase || amb.simbolo !== amb.clase.nombre) break;
        const nombre = `${amb.clase.nombre}.${campo(n, "name")?.text ?? ""}`;
        out.simbolos.push({ nombre, tipo: "metodo", linea: linea(n), fin: fin(n), clase: amb.clase.nombre, anotaciones: anotaciones(n), params: params(campo(n, "parameters")) });
        const cuerpo = campo(n, "body");
        if (cuerpo) visitar(cuerpo, { clase: amb.clase, simbolo: nombre, anonima: false }, false);
        return;
      }
      case "constructor_declaration":
      case "compact_constructor_declaration": {
        // No es símbolo: lo que llama es de la clase, y sus parámetros tipados son locales de ella.
        for (const p of params(campo(n, "parameters"))) if (p.tipo) local(amb.simbolo, p.nombre, p.tipo, n);
        const cuerpo = campo(n, "body");
        if (cuerpo) visitar(cuerpo, amb, enError);
        return;
      }
      case "field_declaration": {
        const t = campo(n, "type")?.text;
        for (const d of hijos(n).filter((c) => c.type === "variable_declarator")) {
          const nombre = campo(d, "name")?.text;
          const tipo = creada(campo(d, "value")) ?? t;
          if (amb.clase && nombre && tipo && amb.simbolo === amb.clase.nombre && !amb.anonima) agregarCampo(amb.clase, { nombre, tipo: tipoUtil(tipo), linea: linea(n) });
        }
        break;
      }
      case "local_variable_declaration": {
        const t = campo(n, "type")?.text;
        for (const d of hijos(n).filter((c) => c.type === "variable_declarator")) {
          const nombre = campo(d, "name")?.text;
          // Lo que se crea es más exacto que lo declarado (`Notifier n = new EmailNotifier()`); `var` solo dice algo con `new`.
          const tipo = creada(campo(d, "value")) ?? (t && t !== "var" ? t : null);
          if (nombre && tipo) local(amb.simbolo, nombre, tipo, n);
        }
        break;
      }
      case "enhanced_for_statement": {
        const t = campo(n, "type")?.text;
        const nombre = campo(n, "name")?.text;
        if (t && t !== "var" && nombre) local(amb.simbolo, nombre, t, n);
        break;
      }
      case "catch_clause":
        for (const c of hijos(n)) visitar(c, amb, true);
        return;
      case "object_creation_expression": {
        // `new X(...) { ... }`: los métodos de la clase anónima son parte del símbolo que la crea.
        for (const c of hijos(n)) visitar(c, c.type === "class_body" ? { ...amb, anonima: true } : amb, enError);
        return;
      }
      case "method_invocation": {
        const nombre = campo(n, "name")?.text;
        const o = campo(n, "object");
        const receptor = o ? (nombreDe(o) ?? corto(o.text)) : null;
        const asignadoA = asignado(n);
        if (nombre) {
          const l: LlamadaBase = { desde: amb.simbolo, linea: linea(n), fin: fin(n), receptor, nombre, args: argsDe(campo(n, "arguments")), ...(enError ? { siFalla: true as const } : {}), texto: corto(n.text), ...(asignadoA ? { asignadoA } : {}) };
          out.llamadas.push(l);
        }
        break;
      }
    }
    for (const c of hijos(n)) visitar(c, amb, enError);
  };
  for (const c of hijos(raiz)) visitar(c, { clase: null, simbolo: null, anonima: false }, false);
  return out;
}

function agregarCampo(clase: SimboloBase, c: CampoBase) {
  const campos = (clase.campos ??= []);
  if (!campos.some((x) => x.nombre === c.nombre)) campos.push(c);
}
