import { readFileSync } from "node:fs";
import { join } from "node:path";
import type { Node } from "web-tree-sitter";
import { obtenerParser } from "../php-parser.js";
import type { RepoFuente } from "../tipos.js";
import { campo, corto, fin, hijos, linea, lineasConError, tipoUtil, valor } from "./comun.js";
import { baseVacia, type AnotacionBase, type BaseArchivo, type CampoBase, type ParametroBase, type SimboloBase, type ValorBase } from "./tipos.js";

/**
 * Base de PHP (dec. 284). No reemplaza a `php-parser.ts`, que sigue dando los símbolos y las invocaciones del índice:
 * la usan las reglas del perfil del proyecto, que necesitan los hechos crudos. Los símbolos llevan los mismos nombres
 * que da php-parser (`Clase.metodo`, `funcion`, `Clase`). Lee clases, interfaces y traits (con bases, atributos
 * PHP 8 y anotaciones de docblock), métodos y funciones con parámetros tipados, campos (propiedades tipadas,
 * parámetros promovidos del constructor y `$this->x = new X()` / `$this->x = $param`), el namespace, los `use`,
 * las llamadas con su receptor normalizado (`$this->repo` → `this.repo`, `self::`/`static::` → `self`), sus
 * argumentos, el camino de error (`catch`) y a qué nombre se asigna lo que devuelven.
 */

/** Último segmento de un nombre con namespace: `\App\Models\User` → `User`. */
const ultimo = (s: string) => s.replace(/^\\/, "").split("\\").pop() ?? s;
const sinBarra = (s: string) => s.replace(/^\\/, "");

/** El texto de un string sin partes dinámicas (`'x'`, `"x"` sin `$`); si no lo es, null. */
function texto(n: Node | null | undefined): string | null {
  if (!n || (n.type !== "string" && n.type !== "encapsed_string")) return null;
  if (hijos(n).some((c) => c.type !== "string_content" && c.type !== "escape_sequence")) return null;
  return hijos(n)
    .map((c) => c.text)
    .join("");
}

/** `$this->a->b` → `this.a.b`, `$x` → `x`, `self::$y` → `self.y`, `Foo` → `Foo`; si no es una cadena de nombres, null. */
function nombreDe(n: Node | null | undefined): string | null {
  if (!n) return null;
  switch (n.type) {
    case "variable_name":
      return n.text.replace(/^\$/, "");
    case "name":
      return n.text;
    case "qualified_name":
      return ultimo(n.text);
    case "relative_scope":
      return n.text === "parent" ? "parent" : "self";
    case "member_access_expression":
    case "nullsafe_member_access_expression": {
      const o = nombreDe(campo(n, "object"));
      const a = campo(n, "name");
      return o && a?.type === "name" ? `${o}.${a.text}` : null;
    }
    case "scoped_property_access_expression": {
      const o = nombreDe(campo(n, "scope"));
      const a = nombreDe(campo(n, "name"));
      return o && a ? `${o}.${a}` : null;
    }
    case "class_constant_access_expression": {
      const [c, k] = hijos(n);
      const o = nombreDe(c);
      if (o && k?.text === "class") return o;
      return o && k ? `${o}.${k.text}` : null;
    }
    default:
      return null;
  }
}

/** La clase de un `new X(...)` (nombre corto); si no lo es, null. */
function creada(n: Node | null | undefined): string | null {
  if (n?.type !== "object_creation_expression") return null;
  const c = hijos(n)[0];
  return c && (c.type === "name" || c.type === "qualified_name") ? ultimo(c.text) : null;
}

/** Un elemento de array es `clave => valor` si tiene la flecha entre sus hijos. */
const conClave = (e: Node) => e.children.some((c) => c?.type === "=>");

function valorDe(n: Node): ValorBase {
  if (n.type === "argument") {
    const nm = campo(n, "name");
    const v = hijos(n).find((c) => c.id !== nm?.id);
    const base = v ? valorDe(v) : valor(n.text);
    return nm ? { ...base, clave: nm.text } : base;
  }
  const lit = texto(n);
  if (lit !== null) return valor(n.text, { literal: lit });
  const nuevo = creada(n);
  if (nuevo) return valor(n.text, { nuevo });
  const nombre = nombreDe(n);
  if (nombre) return valor(n.text, { nombre });
  if (n.type === "array_creation_expression") {
    const elems = hijos(n).filter((c) => c.type === "array_element_initializer");
    // Solo un array asociativo literal tiene campos; una lista (`[Ctrl::class, 'show']`) queda con su texto.
    if (elems.length && elems.every(conClave)) {
      const campos: Record<string, ValorBase> = {};
      for (const e of elems) {
        const [k, v] = hijos(e);
        const clave = texto(k) ?? k?.text;
        if (clave && v) campos[clave] = valorDe(v);
      }
      return valor(n.text, { campos });
    }
  }
  return valor(n.text);
}

const argsDe = (lista: Node | null): ValorBase[] => hijos(lista).filter((a) => a.type !== "comment").map(valorDe);

/** Atributos PHP 8 (`#[Route('/x', methods: ['GET'])]`) del campo `attributes` de una declaración. */
function atributos(n: Node): AnotacionBase[] {
  const out: AnotacionBase[] = [];
  for (const lista of hijos(campo(n, "attributes"))) {
    for (const a of lista.descendantsOfType("attribute").filter(Boolean) as Node[]) {
      const nm = hijos(a).find((c) => c.type === "name" || c.type === "qualified_name");
      if (!nm) continue;
      out.push({ nombre: sinBarra(nm.text), linea: linea(a), args: argsDe(campo(a, "parameters")) });
    }
  }
  return out;
}

/** Los paréntesis balanceados que empiezan en `i` (`s[i] === "("`): su contenido, o null si no cierran. */
function entreParentesis(s: string, i: number): string | null {
  let prof = 0;
  let comilla: string | null = null;
  for (let j = i; j < s.length; j++) {
    const c = s[j]!;
    if (comilla) {
      if (c === "\\") j++;
      else if (c === comilla) comilla = null;
      continue;
    }
    if (c === '"' || c === "'") comilla = c;
    else if (c === "(") prof++;
    else if (c === ")" && --prof === 0) return s.slice(i + 1, j);
  }
  return null;
}

/**
 * Anotaciones del docblock (`@Route("/x", methods={"GET"})`, `@ORM\Column(type="string")`): las que empiezan con
 * mayúscula (las de Doctrine/Symfony; `@param`, `@return` no). El primer string sin nombre queda como argumento
 * literal y cada `clave="valor"` o `clave={...}` como argumento con nombre; lo demás no se descompone.
 */
function anotacionesDoc(n: Node): AnotacionBase[] {
  const prev = n.previousNamedSibling;
  if (prev?.type !== "comment" || !prev.text.startsWith("/**")) return [];
  // El docblock tiene que pegar con la declaración: entre su fin y el inicio, nada más que espacios.
  if (prev.endPosition.row < n.startPosition.row - 1) return [];
  const out: AnotacionBase[] = [];
  const s = prev.text;
  const re = /@([A-Z][\w\\]*)/g;
  for (let m = re.exec(s); m; m = re.exec(s)) {
    const nombre = m[1]!;
    const lineaDoc = prev.startPosition.row + 1 + (s.slice(0, m.index).match(/\n/g)?.length ?? 0);
    const desde = m.index + m[0].length;
    const dentro = s[desde] === "(" ? entreParentesis(s, desde) : null;
    const args: ValorBase[] = [];
    if (dentro !== null) {
      const limpio = dentro.replace(/\n\s*\*\s?/g, " ").trim();
      const primero = /^\s*("([^"]*)"|'([^']*)')/.exec(limpio);
      if (primero) args.push(valor(primero[1]!, { literal: primero[2] ?? primero[3] ?? "" }));
      const reClave = /(\w+)\s*=\s*("([^"]*)"|'([^']*)'|\{[^}]*\}|[\w\\.:]+)/g;
      for (let k = reClave.exec(limpio); k; k = reClave.exec(limpio)) {
        const lit = k[3] ?? k[4];
        args.push(valor(k[2]!, { clave: k[1]!, ...(lit !== undefined ? { literal: lit } : {}) }));
      }
      if (!args.length && limpio) args.push(valor(limpio));
      re.lastIndex = desde + dentro.length + 2;
    }
    out.push({ nombre, linea: lineaDoc, args });
  }
  return out;
}

/** Un tipo escrito, limpio para resolver: `?\App\Cache` → `Cache`, `null|Repo` → `Repo`. */
function tipoPhp(t: string): string {
  const partes = t
    .replace(/^\?/, "")
    .split("|")
    .map((x) => x.trim())
    .filter((x) => x && x.toLowerCase() !== "null");
  return tipoUtil(ultimo(partes[0] ?? t));
}

function params(n: Node | null): ParametroBase[] {
  const out: ParametroBase[] = [];
  for (const p of hijos(n)) {
    if (!/_parameter$/.test(p.type)) continue;
    const nm = campo(p, "name")?.text.replace(/^\$/, "");
    const t = campo(p, "type");
    if (nm) out.push({ nombre: nm, ...(t ? { tipo: sinBarra(t.text) } : {}) });
  }
  return out;
}

function agregarCampo(clase: SimboloBase, c: CampoBase) {
  const campos = (clase.campos ??= []);
  if (!campos.some((x) => x.nombre === c.nombre)) campos.push(c);
}

/** El nombre que recibe el valor de una llamada: `$x = f()`, `$this->x = f()`, `['k' => f()]`. */
function asignado(n: Node): string | null {
  const p = n.parent;
  if (p?.type === "assignment_expression" && campo(p, "right")?.id === n.id) {
    const izq = nombreDe(campo(p, "left"));
    return izq ? izq.split(".").pop()! : null;
  }
  if (p?.type === "array_element_initializer" && conClave(p)) {
    const [k, v] = hijos(p);
    if (v?.id === n.id) return texto(k) ?? k?.text ?? null;
  }
  return null;
}

const LLAMADAS = new Set(["member_call_expression", "nullsafe_member_call_expression", "scoped_call_expression", "function_call_expression"]);

interface Ambito {
  clase: SimboloBase | null;
  simbolo: string | null;
  params: Map<string, string>;
}

export function leerPhp(raiz: Node, ruta: string): BaseArchivo {
  const out = baseVacia(ruta, "php");
  out.errores = lineasConError(raiz);

  const visitar = (n: Node, amb: Ambito, enError: boolean) => {
    switch (n.type) {
      case "namespace_definition": {
        const nm = campo(n, "name")?.text;
        if (nm && out.modulo === undefined) out.modulo = sinBarra(nm);
        break;
      }
      case "namespace_use_declaration": {
        // `use A\B\C;`, `use A\B\C as D;`, `use A\B\{C, D as E};` (y `use function`/`use const`).
        const grupo = campo(n, "body");
        const prefijo = grupo ? hijos(n).find((c) => c.type === "namespace_name")?.text : undefined;
        const clausulas = grupo ? hijos(grupo) : hijos(n);
        for (const c of clausulas.filter((x) => x.type === "namespace_use_clause")) {
          const al = campo(c, "alias");
          const nm = hijos(c).find((x) => x.id !== al?.id && (x.type === "qualified_name" || x.type === "name" || x.type === "namespace_name"));
          if (!nm) continue;
          const modulo = sinBarra(prefijo ? `${prefijo}\\${nm.text}` : nm.text);
          out.imports.push({ modulo, nombres: [], alias: al?.text ?? ultimo(modulo), linea: linea(c) });
        }
        return;
      }
      case "class_declaration":
      case "interface_declaration":
      case "trait_declaration":
      case "enum_declaration": {
        const nombre = campo(n, "name")?.text ?? "";
        const extiende = hijos(n).filter((c) => c.type === "base_clause" || c.type === "class_interface_clause");
        const bases = extiende.flatMap((c) => hijos(c).filter((x) => x.type === "name" || x.type === "qualified_name").map((x) => ultimo(x.text)));
        const clase: SimboloBase = {
          nombre,
          tipo: n.type === "interface_declaration" ? "interfaz" : "clase",
          linea: linea(n),
          fin: fin(n),
          ...(bases.length ? { bases } : {}),
          anotaciones: [...atributos(n), ...anotacionesDoc(n)],
          campos: [],
        };
        out.simbolos.push(clase);
        for (const c of hijos(campo(n, "body"))) visitar(c, { clase, simbolo: nombre, params: new Map() }, enError);
        return;
      }
      case "property_declaration": {
        const t = campo(n, "type");
        if (amb.clase && t) {
          for (const e of hijos(n).filter((c) => c.type === "property_element")) {
            const nm = campo(e, "name")?.text.replace(/^\$/, "");
            if (nm) agregarCampo(amb.clase, { nombre: nm, tipo: tipoPhp(t.text), linea: linea(e) });
          }
        }
        break;
      }
      case "method_declaration":
      case "function_definition": {
        const corto0 = campo(n, "name")?.text ?? "";
        const enClase = n.type === "method_declaration" && amb.clase !== null;
        const nombre = enClase ? `${amb.clase!.nombre}.${corto0}` : corto0;
        const nodoParams = campo(n, "parameters");
        const ps = params(nodoParams);
        out.simbolos.push({
          nombre,
          tipo: enClase ? "metodo" : "funcion",
          linea: linea(n),
          fin: fin(n),
          ...(enClase ? { clase: amb.clase!.nombre } : {}),
          anotaciones: [...atributos(n), ...anotacionesDoc(n)],
          params: ps,
        });
        // Parámetros promovidos del constructor (`private UserRepository $repo`): campos de la clase.
        if (enClase && corto0 === "__construct") {
          for (const p of hijos(nodoParams).filter((x) => x.type === "property_promotion_parameter")) {
            const nm = campo(p, "name")?.text.replace(/^\$/, "");
            const t = campo(p, "type");
            if (nm && t) agregarCampo(amb.clase!, { nombre: nm, tipo: tipoPhp(t.text), linea: linea(p) });
          }
        }
        const mapa = new Map<string, string>();
        for (const p of ps) if (p.tipo) mapa.set(p.nombre, p.tipo);
        const cuerpo: Ambito = { clase: enClase ? amb.clase : null, simbolo: nombre, params: mapa };
        for (const c of hijos(campo(n, "body"))) visitar(c, cuerpo, enError);
        return;
      }
      case "catch_clause": {
        const cuerpo = campo(n, "body");
        for (const c of hijos(n)) visitar(c, amb, enError || c.id === cuerpo?.id);
        return;
      }
      case "assignment_expression": {
        const izq = campo(n, "left");
        const der = campo(n, "right");
        const nuevo = creada(der);
        const izqNombre = nombreDe(izq);
        // `$this->repo = new Repo()` o `$this->repo = $repo` (parámetro tipado) → campo de la clase.
        if (amb.clase && izqNombre?.startsWith("this.") && izqNombre.split(".").length === 2) {
          const tipo = nuevo ?? (der?.type === "variable_name" ? amb.params.get(der.text.replace(/^\$/, "")) : undefined);
          if (tipo) agregarCampo(amb.clase, { nombre: izqNombre.slice(5), tipo: tipoPhp(tipo), linea: linea(n) });
        } else if (izq?.type === "variable_name" && nuevo) {
          out.locales.push({ desde: amb.simbolo, nombre: izq.text.replace(/^\$/, ""), tipo: nuevo, linea: linea(n) });
        }
        break;
      }
    }
    if (LLAMADAS.has(n.type)) {
      let receptor: string | null = null;
      let nombre: string | null = null;
      if (n.type === "function_call_expression") {
        const f = campo(n, "function");
        nombre = f ? (nombreDe(f) ?? null) : null;
      } else {
        const nm = campo(n, "name");
        nombre = nm ? nm.text.replace(/^\$/, "") : null;
        const o = n.type === "scoped_call_expression" ? campo(n, "scope") : campo(n, "object");
        receptor = o ? (nombreDe(o) ?? corto(o.text)) : null;
      }
      const asignadoA = asignado(n);
      if (nombre) {
        out.llamadas.push({
          desde: amb.simbolo,
          linea: linea(n),
          fin: fin(n),
          receptor,
          nombre,
          args: argsDe(campo(n, "arguments")),
          ...(enError ? { siFalla: true as const } : {}),
          texto: corto(n.text),
          ...(asignadoA ? { asignadoA } : {}),
        });
      }
    }
    for (const c of hijos(n)) visitar(c, amb, enError);
  };
  for (const c of hijos(raiz)) visitar(c, { clase: null, simbolo: null, params: new Map() }, false);
  return out;
}

/** Lee la base de los `.php` de un repo (o de los que pasan `filtro`), con la gramática que carga php-parser. */
export async function leerBasePhp(repo: RepoFuente, filtro: (ruta: string) => boolean = () => true): Promise<BaseArchivo[]> {
  const archivos = repo.archivos.filter((a) => a.endsWith(".php") && filtro(a));
  if (!archivos.length) return [];
  const parser = await obtenerParser();
  const out: BaseArchivo[] = [];
  for (const ruta of archivos) {
    let src: string;
    try {
      src = readFileSync(join(repo.raiz, ruta), "utf8");
    } catch {
      continue;
    }
    const arbol = parser.parse(src);
    if (!arbol) continue;
    out.push(leerPhp(arbol.rootNode, ruta));
    arbol.delete();
  }
  return out;
}
