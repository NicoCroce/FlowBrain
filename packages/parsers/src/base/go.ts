import type { Node } from "web-tree-sitter";
import { campo, corto, fin, hijos, linea, lineasConError, valor } from "./comun.js";
import { baseVacia, type BaseArchivo, type CampoBase, type ParametroBase, type SimboloBase, type ValorBase } from "./tipos.js";

/**
 * Base de Go: funciones, métodos (`func (s *Store) Get()` → `Store.Get`, con la variable receptora), structs (con sus
 * campos y los embebidos como bases), interfaces (con sus métodos como símbolos), tipos definidos, imports (con el
 * nombre con que queda cada paquete), llamadas con receptor y argumentos, locales con tipo escrito o creadas con un
 * literal `T{}`/`&T{}` y el camino de error (`if err != nil { … }`). Las funciones anónimas son parte de la que las
 * contiene. Go no tiene anotaciones. Qué struct implementa qué interfaz no se escribe: no se ve desde un archivo solo.
 */

/** El nombre corto de un tipo con nombre (`Store`, `pkg.Store`, `*Store`, `Store[T]`); `null` si es un slice, map, func, etc. */
function nombreTipo(n: Node | null): string | null {
  if (!n) return null;
  switch (n.type) {
    case "type_identifier":
      return n.text;
    case "qualified_type":
      return campo(n, "name")?.text ?? null;
    case "pointer_type":
    case "parenthesized_type":
    case "type_elem":
      return nombreTipo(hijos(n)[0] ?? null);
    case "generic_type":
      return nombreTipo(campo(n, "type"));
    default:
      return null;
  }
}

/** El texto de un string literal de Go (interpretado o raw), como está escrito entre las comillas; `null` si no es uno. */
function texto(n: Node | null): string | null {
  if (!n) return null;
  if (n.type === "interpreted_string_literal")
    return hijos(n)
      .filter((c) => c.type === "interpreted_string_literal_content" || c.type === "escape_sequence")
      .map((c) => c.text)
      .join("");
  if (n.type === "raw_string_literal") return n.text.slice(1, -1);
  return null;
}

/** `a.b.c` como texto, si es una cadena de identificadores; si no, null. */
function nombreDe(n: Node | null): string | null {
  if (!n) return null;
  if (n.type === "identifier") return n.text;
  if (n.type === "selector_expression") {
    const o = nombreDe(campo(n, "operand"));
    const f = campo(n, "field")?.text;
    return o && f ? `${o}.${f}` : null;
  }
  return null;
}

/** El composite literal de `T{...}` o `&T{...}`. */
function literalCompuesto(n: Node | null): Node | null {
  if (n?.type === "composite_literal") return n;
  if (n?.type === "unary_expression" && n.text.startsWith("&")) return literalCompuesto(campo(n, "operand"));
  if (n?.type === "parenthesized_expression") return literalCompuesto(hijos(n)[0] ?? null);
  return null;
}

/** El tipo con nombre que crea un `T{...}` / `&T{...}` (`nuevo`). */
const creada = (n: Node | null): string | null => nombreTipo(campo(literalCompuesto(n), "type"));

/** Lo de adentro de un `literal_element` (o el nodo mismo). */
const elemento = (n: Node | null): Node | null => (n?.type === "literal_element" ? (hijos(n)[0] ?? null) : n);

function valorDe(n: Node): ValorBase {
  const lit = texto(n);
  if (lit !== null) return valor(n.text, { literal: lit });
  const compuesto = literalCompuesto(n);
  if (compuesto) {
    const nuevo = nombreTipo(campo(compuesto, "type"));
    const campos: Record<string, ValorBase> = {};
    for (const k of hijos(campo(compuesto, "body")).filter((c) => c.type === "keyed_element")) {
      const clave = elemento(campo(k, "key"));
      const v = elemento(campo(k, "value"));
      const nombre = clave ? (texto(clave) ?? nombreDe(clave) ?? clave.text) : null;
      if (nombre && v) campos[nombre] = valorDe(v);
    }
    return valor(n.text, { ...(nuevo ? { nuevo } : {}), ...(Object.keys(campos).length ? { campos } : {}) });
  }
  const nombre = nombreDe(n);
  if (nombre) return valor(n.text, { nombre });
  return valor(n.text);
}

const argsDe = (lista: Node | null): ValorBase[] => hijos(lista).filter((a) => a.type !== "comment").map(valorDe);

/** Los parámetros de una lista (`a, b string`, `xs ...int`), con su tipo como está escrito. */
function params(lista: Node | null): ParametroBase[] {
  const out: ParametroBase[] = [];
  for (const p of hijos(lista)) {
    if (p.type !== "parameter_declaration" && p.type !== "variadic_parameter_declaration") continue;
    const t = campo(p, "type")?.text;
    for (const n of p.childrenForFieldName("name")) if (n) out.push({ nombre: n.text, ...(t ? { tipo: p.type === "variadic_parameter_declaration" ? `...${t}` : t } : {}) });
  }
  return out;
}

/** El nombre con que queda un paquete importado sin alias: el último segmento, salvo un sufijo de versión (`chi/v5` → `chi`, `yaml.v3` → `yaml`). */
function nombreDePaquete(ruta: string): string {
  const partes = ruta.split("/");
  let ultimo = partes.pop() ?? ruta;
  if (/^v\d+$/.test(ultimo) && partes.length) ultimo = partes.pop()!;
  return ultimo.replace(/\.v\d+$/, "").replace(/^go-/, "");
}

/** `err != nil` (o `nil != err`) con un identificador que empieza con `err`: el bloque es el camino de error. `==` dice que lo es el `else`. */
function condicionDeError(c: Node | null): "!=" | "==" | null {
  if (c?.type !== "binary_expression") return null;
  const op = campo(c, "operator")?.text;
  if (op !== "!=" && op !== "==") return null;
  const [a, b] = [campo(c, "left"), campo(c, "right")];
  const esErr = (x: Node | null) => x?.type === "identifier" && /^err/i.test(x.text);
  const esNil = (x: Node | null) => x?.type === "nil";
  return (esErr(a) && esNil(b)) || (esNil(a) && esErr(b)) ? op : null;
}

interface Ambito {
  simbolo: string | null;
}

export function leerGo(raiz: Node, ruta: string): BaseArchivo {
  const out = baseVacia(ruta, "go");
  out.errores = lineasConError(raiz);

  const local = (amb: Ambito, nombre: Node, tipo: string | null) => {
    if (tipo && nombre.text !== "_") out.locales.push({ desde: amb.simbolo, nombre: nombre.text, tipo, linea: linea(nombre) });
  };

  const tipoDeclarado = (spec: Node) => {
    const nombre = campo(spec, "name")?.text ?? "";
    const t = campo(spec, "type");
    if (!nombre || !t) return;
    if (t.type === "interface_type") {
      const bases = hijos(t)
        .filter((c) => c.type === "type_elem")
        .map((c) => nombreTipo(c))
        .filter((x): x is string => !!x);
      out.simbolos.push({ nombre, tipo: "interfaz", linea: linea(spec), fin: fin(spec), ...(bases.length ? { bases } : {}), anotaciones: [] });
      for (const m of hijos(t).filter((c) => c.type === "method_elem")) {
        const corto0 = campo(m, "name")?.text;
        if (corto0) out.simbolos.push({ nombre: `${nombre}.${corto0}`, tipo: "metodo", linea: linea(m), fin: fin(m), clase: nombre, anotaciones: [], params: params(campo(m, "parameters")) });
      }
      return;
    }
    const clase: SimboloBase = { nombre, tipo: "clase", linea: linea(spec), fin: fin(spec), anotaciones: [] };
    if (t.type === "struct_type") {
      const campos: CampoBase[] = [];
      const bases: string[] = [];
      for (const f of hijos(hijos(t).find((c) => c.type === "field_declaration_list"))) {
        if (f.type !== "field_declaration") continue;
        const tf = campo(f, "type");
        const nombres = f.childrenForFieldName("name").filter(Boolean) as Node[];
        const tipo = nombreTipo(tf) ?? tf?.text ?? "";
        if (!nombres.length) {
          // Campo embebido: sus métodos y campos son de la struct (promoción), y se nombra por su tipo.
          const b = nombreTipo(tf);
          if (b) {
            bases.push(b);
            campos.push({ nombre: b, tipo: b, linea: linea(f) });
          }
        } else for (const n of nombres) campos.push({ nombre: n.text, tipo, linea: linea(f) });
      }
      clase.campos = campos;
      if (bases.length) clase.bases = bases;
    }
    out.simbolos.push(clase);
  };

  const visitar = (n: Node, amb: Ambito, enError: boolean) => {
    switch (n.type) {
      case "package_clause":
      {
        const m = hijos(n)[0]?.text;
        if (m) out.modulo = m;
        return;
      }
      case "import_spec": {
        const modulo = texto(campo(n, "path")) ?? "";
        const nombre = campo(n, "name");
        if (nombre?.type === "dot") out.imports.push({ modulo, nombres: [], todo: true, linea: linea(n) });
        else out.imports.push({ modulo, nombres: [], alias: nombre?.text ?? nombreDePaquete(modulo), linea: linea(n) });
        return;
      }
      case "type_spec":
        tipoDeclarado(n);
        return;
      case "type_alias":
        return;
      case "function_declaration":
      case "method_declaration": {
        const corto0 = campo(n, "name")?.text ?? "";
        const ps = params(campo(n, "parameters"));
        let nombre = corto0;
        const s: SimboloBase = { nombre, tipo: "funcion", linea: linea(n), fin: fin(n), anotaciones: [], params: ps };
        if (n.type === "method_declaration") {
          const r = hijos(campo(n, "receiver")).find((c) => c.type === "parameter_declaration");
          const clase = nombreTipo(campo(r ?? null, "type"));
          if (clase) {
            nombre = `${clase}.${corto0}`;
            Object.assign(s, { nombre, tipo: "metodo", clase });
            const v = campo(r ?? null, "name")?.text;
            if (v && v !== "_") s.receptor = v;
          }
        }
        out.simbolos.push(s);
        const body = campo(n, "body");
        if (body) visitar(body, { simbolo: nombre }, false);
        return;
      }
      case "func_literal": {
        // Una función anónima no es un símbolo: lo que llama es de la que la contiene. Sus parámetros tipados son locales.
        for (const p of hijos(campo(n, "parameters"))) {
          const t = nombreTipo(campo(p, "type"));
          for (const v of p.childrenForFieldName("name")) if (v) local(amb, v, t);
        }
        const body = campo(n, "body");
        if (body) visitar(body, amb, enError);
        return;
      }
      case "if_statement": {
        const cond = condicionDeError(campo(n, "condition"));
        const ini = campo(n, "initializer");
        if (ini) visitar(ini, amb, enError);
        const c = campo(n, "condition");
        if (c) visitar(c, amb, enError);
        const si = campo(n, "consequence");
        if (si) visitar(si, amb, enError || cond === "!=");
        const no = campo(n, "alternative");
        if (no) visitar(no, amb, enError || cond === "==");
        return;
      }
      case "short_var_declaration": {
        // `x := &Store{}`, `x := Store{}`: la local se crea con un literal del tipo.
        const izq = hijos(campo(n, "left"));
        const der = hijos(campo(n, "right"));
        if (izq.length === der.length) izq.forEach((v, i) => v.type === "identifier" && local(amb, v, creada(der[i]!)));
        break;
      }
      case "var_spec": {
        // `var x Store`, `var x *Store = …` (manda el tipo escrito) o `var x = &Store{}`.
        const t = nombreTipo(campo(n, "type"));
        const nombres = n.childrenForFieldName("name").filter(Boolean) as Node[];
        const valores = hijos(campo(n, "value"));
        nombres.forEach((v, i) => local(amb, v, t ?? (valores.length === nombres.length ? creada(valores[i]!) : null)));
        break;
      }
      case "call_expression": {
        const f = campo(n, "function");
        let receptor: string | null = null;
        let nombre: string | null = null;
        if (f?.type === "identifier") nombre = f.text;
        else if (f?.type === "selector_expression") {
          nombre = campo(f, "field")?.text ?? null;
          const o = campo(f, "operand");
          receptor = o ? (nombreDe(o) ?? corto(o.text)) : null;
        }
        const asignadoA = asignado(n);
        if (nombre) out.llamadas.push({ desde: amb.simbolo, linea: linea(n), fin: fin(n), receptor, nombre, args: argsDe(campo(n, "arguments")), ...(enError ? { siFalla: true as const } : {}), texto: corto(n.text), ...(asignadoA ? { asignadoA } : {}) });
        break;
      }
    }
    for (const c of hijos(n)) visitar(c, amb, enError);
  };
  for (const c of hijos(raiz)) visitar(c, { simbolo: null }, false);
  return out;
}

/**
 * A qué nombre va lo que devuelve una llamada: `x := f()`, `x, err := f()` y `var x = f()` → `x`; `s.x = f()` → `x`;
 * `T{K: f()}` → `K`. Con varios valores a la izquierda y una sola llamada a la derecha, el primero (el resultado).
 */
function asignado(n: Node): string | null {
  const p = n.parent;
  if (p?.type === "literal_element") {
    const k = p.parent?.type === "keyed_element" && campo(p.parent, "value")?.id === p.id ? elemento(campo(p.parent, "key")) : null;
    return k ? (texto(k) ?? nombreDe(k)?.split(".").pop() ?? null) : null;
  }
  if (p?.type !== "expression_list") return null;
  const d = p.parent;
  const i = hijos(p).findIndex((c) => c.id === n.id);
  let izq: Node[] = [];
  if ((d?.type === "short_var_declaration" || d?.type === "assignment_statement") && campo(d, "right")?.id === p.id) izq = hijos(campo(d, "left"));
  else if (d?.type === "var_spec" && campo(d, "value")?.id === p.id) izq = d.childrenForFieldName("name").filter(Boolean) as Node[];
  const der = hijos(p).length;
  const v = der === 1 ? izq[0] : izq[i];
  const nombre = v ? nombreDe(v)?.split(".").pop() : null;
  return nombre && nombre !== "_" ? nombre : null;
}
