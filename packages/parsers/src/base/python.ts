import type { Node } from "web-tree-sitter";
import { campo, corto, fin, hijos, linea, lineasConError, tipoUtil, valor } from "./comun.js";
import { baseVacia, type AnotacionBase, type BaseArchivo, type CampoBase, type ParametroBase, type SimboloBase, type ValorBase } from "./tipos.js";

/**
 * Base de Python: clases (con bases y decoradores), funciones y métodos (con parámetros tipados), imports, llamadas
 * con su receptor y argumentos, campos de la clase (anotados, recibidos en `__init__` o creados con `X()`), locales
 * creadas con `X()` y el camino de error (`except`).
 */

function texto(n: Node | null): string | null {
  if (!n || n.type !== "string") return null;
  if (hijos(n).some((c) => c.type === "interpolation")) return null;
  return hijos(n)
    .filter((c) => c.type === "string_content" || c.type === "escape_sequence")
    .map((c) => c.text)
    .join("");
}

/** `a.b.c` como texto, si es una cadena de identificadores; si no, null. */
function nombreDe(n: Node | null): string | null {
  if (!n) return null;
  if (n.type === "identifier") return n.text;
  if (n.type === "attribute") {
    const o = nombreDe(campo(n, "object"));
    const a = campo(n, "attribute")?.text;
    return o && a ? `${o}.${a}` : null;
  }
  return null;
}

/** La clase que crea una expresión `X(...)` o `mod.X(...)`, si su nombre empieza con mayúscula. */
function creada(n: Node | null): string | null {
  if (n?.type !== "call") return null;
  const f = nombreDe(campo(n, "function"));
  const ultimo = f?.split(".").pop();
  return ultimo && /^[A-Z]/.test(ultimo) ? ultimo : null;
}

function valorDe(n: Node): ValorBase {
  if (n.type === "keyword_argument") {
    const v = campo(n, "value");
    return { ...(v ? valorDe(v) : valor(n.text)), clave: campo(n, "name")?.text ?? "" };
  }
  const lit = texto(n);
  if (lit !== null) return valor(n.text, { literal: lit });
  const nuevo = creada(n);
  if (nuevo) return valor(n.text, { nuevo });
  const nombre = nombreDe(n);
  if (nombre) return valor(n.text, { nombre });
  if (n.type === "dictionary") {
    const campos: Record<string, ValorBase> = {};
    for (const p of hijos(n).filter((c) => c.type === "pair")) {
      const k = texto(campo(p, "key")) ?? campo(p, "key")?.text;
      const v = campo(p, "value");
      if (k && v) campos[k] = valorDe(v);
    }
    return valor(n.text, { campos });
  }
  return valor(n.text);
}

const argsDe = (lista: Node | null): ValorBase[] => hijos(lista).filter((a) => a.type !== "comment").map(valorDe);

function decoradores(n: Node): AnotacionBase[] {
  if (n.parent?.type !== "decorated_definition") return [];
  return hijos(n.parent)
    .filter((d) => d.type === "decorator")
    .map((d) => {
      const e = hijos(d)[0];
      if (e?.type === "call") return { nombre: nombreDe(campo(e, "function")) ?? corto(campo(e, "function")?.text ?? e.text), linea: linea(d), args: argsDe(campo(e, "arguments")) };
      return { nombre: nombreDe(e ?? null) ?? corto(e?.text ?? ""), linea: linea(d), args: [] };
    });
}

function params(n: Node | null): ParametroBase[] {
  const out: ParametroBase[] = [];
  for (const p of hijos(n)) {
    if (p.type === "identifier") out.push({ nombre: p.text });
    else if (p.type === "typed_parameter") {
      const id = hijos(p).find((c) => c.type === "identifier");
      const t = campo(p, "type");
      if (id) out.push({ nombre: id.text, ...(t ? { tipo: t.text } : {}) });
    } else if (p.type === "default_parameter" || p.type === "typed_default_parameter") {
      const nombre = campo(p, "name")?.text;
      const t = campo(p, "type");
      // `repo: Repo = Depends(get_repo)`: el tipo dice qué es; sin tipo, lo que se crea por defecto.
      const v = campo(p, "value");
      const tipo = t?.text ?? creada(v) ?? undefined;
      if (nombre) out.push({ nombre, ...(tipo ? { tipo } : {}) });
    }
  }
  return out;
}

interface Ambito {
  clase: SimboloBase | null;
  simbolo: string | null;
  params: Map<string, string>;
}

export function leerPython(raiz: Node, ruta: string): BaseArchivo {
  const out = baseVacia(ruta, "python");
  out.errores = lineasConError(raiz);

  const visitar = (n: Node, amb: Ambito, enError: boolean) => {
    switch (n.type) {
      case "import_statement": {
        for (const c of hijos(n)) {
          if (c.type === "dotted_name") out.imports.push({ modulo: c.text, nombres: [], alias: c.text, linea: linea(n) });
          else if (c.type === "aliased_import") out.imports.push({ modulo: campo(c, "name")?.text ?? "", nombres: [], alias: campo(c, "alias")?.text ?? "", linea: linea(n) });
        }
        return;
      }
      case "import_from_statement": {
        const modulo = campo(n, "module_name")?.text ?? "";
        const nombres: Array<{ nombre: string; alias: string }> = [];
        let todo = false;
        for (const c of hijos(n)) {
          if (c === campo(n, "module_name")) continue;
          if (c.type === "dotted_name") nombres.push({ nombre: c.text, alias: c.text });
          else if (c.type === "aliased_import") nombres.push({ nombre: campo(c, "name")?.text ?? "", alias: campo(c, "alias")?.text ?? "" });
          else if (c.type === "wildcard_import") todo = true;
        }
        out.imports.push({ modulo, nombres, ...(todo ? { todo: true as const } : {}), linea: linea(n) });
        return;
      }
      case "class_definition": {
        const nombre = campo(n, "name")?.text ?? "";
        const bases = hijos(campo(n, "superclasses"))
          .filter((b) => b.type !== "keyword_argument")
          .map((b) => (nombreDe(b) ?? b.text).split(".").pop()!)
          .filter(Boolean);
        const inicio = n.parent?.type === "decorated_definition" ? n.parent : n;
        const clase: SimboloBase = { nombre, tipo: /^(Protocol|ABC|Interface)$/.test(bases[0] ?? "") && bases.length === 1 ? "interfaz" : "clase", linea: linea(inicio), fin: fin(n), ...(bases.length ? { bases } : {}), anotaciones: decoradores(n), campos: [] };
        out.simbolos.push(clase);
        for (const c of hijos(campo(n, "body"))) visitar(c, { clase, simbolo: nombre, params: new Map() }, enError);
        return;
      }
      case "function_definition": {
        const corto0 = campo(n, "name")?.text ?? "";
        // En el cuerpo de una clase es un método; en el archivo, una función; dentro de otra función, es parte de ella.
        const enClase = amb.clase !== null && amb.simbolo === amb.clase.nombre;
        const anidada = !enClase && amb.simbolo !== null;
        const nombre = enClase ? `${amb.clase!.nombre}.${corto0}` : anidada ? amb.simbolo! : corto0;
        const ps = params(campo(n, "parameters"));
        const inicio = n.parent?.type === "decorated_definition" ? n.parent : n;
        // Una función anidada no es un símbolo propio: lo que llama es de la que la contiene.
        if (!anidada) {
          out.simbolos.push({ nombre, tipo: enClase ? "metodo" : "funcion", linea: linea(inicio), fin: fin(n), ...(enClase ? { clase: amb.clase!.nombre } : {}), anotaciones: decoradores(n), params: ps });
        }
        const mapa = new Map(anidada ? amb.params : []);
        for (const p of ps) if (p.tipo) mapa.set(p.nombre, p.tipo);
        const cuerpo: Ambito = { clase: amb.clase, simbolo: nombre, params: mapa };
        for (const c of hijos(campo(n, "body"))) visitar(c, cuerpo, enError);
        return;
      }
      case "except_clause":
      case "except_group_clause":
        for (const c of hijos(n)) visitar(c, amb, true);
        return;
      case "assignment": {
        const izq = campo(n, "left");
        const der = campo(n, "right");
        const tipoDecl = campo(n, "type")?.text;
        const nuevo = creada(der);
        const izqNombre = nombreDe(izq);
        // `self.repo = UserRepo()`, `self.repo: Repo = repo`, `self.repo = repo` (parámetro tipado) → campo de la clase.
        if (amb.clase && izqNombre?.startsWith("self.") && izqNombre.split(".").length === 2) {
          const tipo = tipoDecl ?? nuevo ?? (der?.type === "identifier" ? amb.params.get(der.text) : undefined);
          if (tipo) agregarCampo(amb.clase, { nombre: izqNombre.slice(5), tipo: tipoUtil(tipo), linea: linea(n) });
        } else if (amb.clase && amb.simbolo === amb.clase.nombre && izq?.type === "identifier" && (tipoDecl || nuevo)) {
          // Atributo de clase anotado (`repo: UserRepo`) o creado (`repo = UserRepo()`).
          agregarCampo(amb.clase, { nombre: izq.text, tipo: tipoUtil(tipoDecl ?? nuevo!), linea: linea(n) });
        } else if (izq?.type === "identifier" && (tipoDecl || nuevo)) {
          out.locales.push({ desde: amb.simbolo, nombre: izq.text, tipo: tipoUtil(tipoDecl ?? nuevo!), linea: linea(n) });
        }
        break;
      }
      case "call": {
        const f = campo(n, "function");
        let receptor: string | null = null;
        let nombre: string | null = null;
        if (f?.type === "identifier") nombre = f.text;
        else if (f?.type === "attribute") {
          nombre = campo(f, "attribute")?.text ?? null;
          const o = campo(f, "object");
          receptor = o ? (nombreDe(o) ?? corto(o.text)) : null;
        }
        const asignadoA = asignado(n);
        if (nombre) out.llamadas.push({ desde: amb.simbolo, linea: linea(n), fin: fin(n), receptor, nombre, args: argsDe(campo(n, "arguments")), ...(enError ? { siFalla: true as const } : {}), texto: corto(n.text), ...(asignadoA ? { asignadoA } : {}) });
        break;
      }
    }
    for (const c of hijos(n)) visitar(c, amb, enError);
  };
  for (const c of hijos(raiz)) visitar(c, { clase: null, simbolo: null, params: new Map() }, false);
  return out;
}

/** El nombre que recibe el valor de una llamada: `x = f()`, `self.x = f()`, `{"x": f()}`, `f(x=g())` no. */
function asignado(n: Node): string | null {
  const p = n.parent;
  if (p?.type === "assignment" && campo(p, "right")?.id === n.id) {
    const izq = nombreDe(campo(p, "left"));
    return izq ? izq.split(".").pop()! : null;
  }
  if (p?.type === "pair" && campo(p, "value")?.id === n.id) {
    const k = campo(p, "key");
    return texto(k) ?? k?.text ?? null;
  }
  return null;
}

function agregarCampo(clase: SimboloBase, c: CampoBase) {
  const campos = (clase.campos ??= []);
  if (!campos.some((x) => x.nombre === c.nombre)) campos.push(c);
}
