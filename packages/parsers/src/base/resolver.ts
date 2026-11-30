import { cmp } from "@flowbrain/core";
import type { ArchivoCrudo, Invocacion, LlamadaSinResolver } from "../tipos.js";
import { tipoUtil } from "./comun.js";
import type { BaseArchivo, LlamadaBase, SimboloBase } from "./tipos.js";

/**
 * Resolución de nombres de la base (dec. 284), sin tipos: una llamada va a un símbolo del repo solo si lo dicen los
 * imports y lo que el propio código declara (el tipo escrito de un parámetro o un campo, la clase con que se crea una
 * variable, `self`/`this`, el receptor de un método de Go, el paquete de Go o de Java, el namespace de C#). Lo que no
 * se puede resolver y se llama como algún método del repo queda en `sinResolver` con sus candidatos: un hueco avisado,
 * nunca una relación. Una llamada a algo que el repo no declara (una librería) no es un hueco.
 */

interface Clase {
  base: BaseArchivo;
  s: SimboloBase;
  metodos: Map<string, SimboloBase>;
}

export interface OpcionesResolver {
  /** Go: el módulo de cada `go.mod` del repo (`carpeta` relativa a la raíz, `""` para la raíz). */
  modulosGo?: Array<{ carpeta: string; modulo: string }>;
}

const dir = (ruta: string) => (ruta.includes("/") ? ruta.slice(0, ruta.lastIndexOf("/")) : "");
/** `app/repo.py` → `app.repo`; `app/__init__.py` → `app`. */
const moduloPython = (ruta: string) =>
  ruta
    .replace(/\.pyi?$/, "")
    .replace(/\/__init__$/, "")
    .split("/")
    .join(".");
const RECEPTOR_PROPIO = new Set(["self", "this", "cls", "base", "super", "super()", "Me"]);

/** Resolución de las llamadas de un repo: un `ArchivoCrudo` por archivo de la base, con símbolos, invocaciones y huecos. */
export function resolverBase(bases: BaseArchivo[], opciones: OpcionesResolver = {}): ArchivoCrudo[] {
  // ---------- índices ----------
  const clases = new Map<string, Clase[]>();
  const claseDe = new Map<string, Clase>();
  const funciones = new Map<string, Map<string, SimboloBase>>();
  const metodosPorNombre = new Map<string, Set<string>>();
  const porArchivo = new Map(bases.map((b) => [b.ruta, b]));
  for (const b of bases) {
    const fs = new Map<string, SimboloBase>();
    funciones.set(b.ruta, fs);
    for (const s of b.simbolos) {
      if (s.tipo === "clase" || s.tipo === "interfaz") {
        const c: Clase = { base: b, s, metodos: new Map() };
        (clases.get(s.nombre) ?? clases.set(s.nombre, []).get(s.nombre)!).push(c);
        claseDe.set(`${b.ruta}#${s.nombre}`, c);
      } else if (s.tipo === "funcion") fs.set(s.nombre, s);
    }
    for (const s of b.simbolos) {
      if (s.tipo !== "metodo" || !s.clase) continue;
      const c = claseDe.get(`${b.ruta}#${s.clase}`);
      const corto = s.nombre.slice(s.clase.length + 1);
      // Go declara métodos fuera del struct y a veces en otro archivo del paquete.
      const destino = c ?? (b.lenguaje === "go" ? [...(clases.get(s.clase) ?? [])].find((x) => dir(x.base.ruta) === dir(b.ruta)) : undefined);
      if (destino && !destino.metodos.has(corto)) destino.metodos.set(corto, s);
      (metodosPorNombre.get(corto) ?? metodosPorNombre.set(corto, new Set()).get(corto)!).add(s.clase ? `${s.clase}.${corto}` : corto);
    }
  }
  // Go: un struct sin métodos en su archivo, con métodos en otro archivo del mismo paquete.
  for (const b of bases.filter((x) => x.lenguaje === "go")) {
    for (const s of b.simbolos) {
      if (s.tipo !== "metodo" || !s.clase || claseDe.has(`${b.ruta}#${s.clase}`)) continue;
      const c = (clases.get(s.clase) ?? []).find((x) => dir(x.base.ruta) === dir(b.ruta));
      if (c && !c.metodos.has(s.nombre.slice(s.clase.length + 1))) c.metodos.set(s.nombre.slice(s.clase.length + 1), s);
    }
  }
  // Implementaciones: quién hereda de quién (por nombre corto, dentro del repo).
  const hijas = new Map<string, Clase[]>();
  for (const cs of clases.values()) for (const c of cs) for (const b of c.s.bases ?? []) (hijas.get(b) ?? hijas.set(b, []).get(b)!).push(c);
  // Go: una struct implementa una interfaz sin declararlo: si tiene todos sus métodos (por nombre), es una implementación.
  const todasGo = [...clases.values()].flat().filter((c) => c.base.lenguaje === "go");
  for (const i of todasGo.filter((c) => c.s.tipo === "interfaz" && c.metodos.size)) {
    for (const c of todasGo) {
      if (c.s.tipo !== "clase" || (c.s.bases ?? []).includes(i.s.nombre)) continue;
      if ([...i.metodos.keys()].every((m) => c.metodos.has(m))) (hijas.get(i.s.nombre) ?? hijas.set(i.s.nombre, []).get(i.s.nombre)!).push(c);
    }
  }

  // Python: módulo → archivo.
  const modPy = new Map<string, string[]>();
  for (const b of bases.filter((x) => x.lenguaje === "python")) {
    const m = moduloPython(b.ruta).split(".");
    // `src/app/repo.py` se importa como `app.repo` o `src.app.repo`: se registran todos los sufijos.
    for (let i = 0; i < m.length; i++) {
      const k = m.slice(i).join(".");
      (modPy.get(k) ?? modPy.set(k, []).get(k)!).push(b.ruta);
    }
  }
  const archivoPython = (desde: BaseArchivo, modulo: string): string | null => {
    let m = modulo;
    if (m.startsWith(".")) {
      const puntos = /^\.+/.exec(m)![0].length;
      let d = dir(desde.ruta).split("/").filter(Boolean);
      d = d.slice(0, d.length - (puntos - 1));
      m = [...d, ...m.slice(puntos).split(".").filter(Boolean)].join(".");
      const exacto = bases.find((b) => b.lenguaje === "python" && moduloPython(b.ruta) === m);
      return exacto?.ruta ?? null;
    }
    const hits = modPy.get(m) ?? [];
    return hits.length === 1 ? hits[0]! : null;
  };
  // Go: ruta de import → carpeta del repo.
  const carpetaGo = (ruta: string): string | null => {
    for (const { carpeta, modulo } of opciones.modulosGo ?? []) {
      if (ruta === modulo) return carpeta;
      if (ruta.startsWith(modulo + "/")) return [carpeta, ruta.slice(modulo.length + 1)].filter(Boolean).join("/");
    }
    return null;
  };
  const archivosDeCarpeta = (d: string) => bases.filter((b) => dir(b.ruta) === d);

  // ---------- resolución por archivo ----------
  const out: ArchivoCrudo[] = [];
  for (const b of bases) {
    const invoca: Invocacion[] = [];
    const sinResolver: LlamadaSinResolver[] = [];
    const importa = new Set<string>();
    const simbolos = new Map(b.simbolos.map((s) => [s.nombre, s]));

    // Lo que trae cada import: nombre local → (archivo, nombre) o carpeta/módulo.
    const nombresImportados = new Map<string, { archivo: string; nombre: string }>();
    const modulosImportados = new Map<string, string[]>();
    const visibles = new Set<string>([b.modulo ?? ""]);
    const fqn = new Map<string, string>();
    for (const i of b.imports) {
      if (b.lenguaje === "python") {
        const a = archivoPython(b, i.modulo);
        if (i.nombres.length) {
          for (const n of i.nombres) {
            // `from paquete import modulo` trae un módulo, no un nombre.
            const sub = archivoPython(b, i.modulo.endsWith(".") ? `${i.modulo}${n.nombre}` : `${i.modulo}.${n.nombre}`);
            if (sub) {
              modulosImportados.set(n.alias, [sub]);
              importa.add(sub);
            } else if (a) {
              nombresImportados.set(n.alias, { archivo: a, nombre: n.nombre });
              importa.add(a);
            }
          }
        } else if (a) {
          modulosImportados.set(i.alias ?? i.modulo, [a]);
          importa.add(a);
        }
        if (i.todo && a) for (const s of porArchivo.get(a)?.simbolos ?? []) if (s.tipo !== "metodo") nombresImportados.set(s.nombre, { archivo: a, nombre: s.nombre });
      } else if (b.lenguaje === "go") {
        const c = carpetaGo(i.modulo);
        if (c !== null) {
          const fs = archivosDeCarpeta(c).map((x) => x.ruta);
          modulosImportados.set(i.alias ?? i.modulo.split("/").pop()!, fs);
          for (const f of fs) importa.add(f);
        }
      } else if (b.lenguaje === "java" || b.lenguaje === "kotlin" || b.lenguaje === "csharp") {
        if (i.todo) visibles.add(i.modulo);
        else {
          const partes = i.modulo.split(".");
          const corto = i.alias ?? partes[partes.length - 1]!;
          fqn.set(corto, i.modulo);
          visibles.add(partes.slice(0, -1).join("."));
          if (b.lenguaje === "csharp") visibles.add(i.modulo);
        }
      } else if (b.lenguaje === "ruby") {
        const a = i.modulo.replace(/^\.\//, "");
        const hit = bases.find((x) => x.ruta === a || x.ruta === `${a}.rb` || x.ruta.endsWith(`/${a}.rb`));
        if (hit) importa.add(hit.ruta);
      }
    }

    /** La clase del repo con este nombre corto que este archivo ve (por import, paquete, namespace o, si es única, por nombre). */
    const clase = (nombre: string): Clase[] => {
      const corto = tipoUtil(nombre);
      const imp = nombresImportados.get(corto);
      if (imp) {
        const c = claseDe.get(`${imp.archivo}#${imp.nombre}`);
        return c ? [c] : [];
      }
      const todas = clases.get(corto) ?? [];
      if (todas.length <= 1) return todas;
      const propia = todas.filter((c) => c.base.ruta === b.ruta);
      if (propia.length) return propia;
      const f = fqn.get(corto);
      if (f) {
        const hit = todas.filter((c) => `${c.base.modulo ?? ""}.${c.s.nombre}` === f);
        if (hit.length) return hit;
      }
      if (b.lenguaje === "go") {
        const mismo = todas.filter((c) => dir(c.base.ruta) === dir(b.ruta));
        if (mismo.length) return mismo;
      }
      const vis = todas.filter((c) => visibles.has(c.base.modulo ?? ""));
      return vis.length ? vis : todas;
    };

    /** El método `m` de una clase o de sus bases del repo; si es abstracto (interfaz), sus implementaciones. */
    const metodoEn = (c: Clase, m: string, vistas = new Set<Clase>()): Array<{ c: Clase; s: SimboloBase }> => {
      if (vistas.has(c)) return [];
      vistas.add(c);
      const propio = c.metodos.get(m);
      if (propio && c.s.tipo !== "interfaz") return [{ c, s: propio }];
      // Una interfaz (o un método no definido acá): sus implementaciones en el repo.
      if (c.s.tipo === "interfaz" || !propio) {
        for (const base of c.s.bases ?? []) {
          for (const cb of clase(base)) {
            const r = metodoEn(cb, m, vistas);
            if (r.length) return r;
          }
        }
      }
      if (c.s.tipo === "interfaz" || propio) {
        const impls: Array<{ c: Clase; s: SimboloBase }> = [];
        const pila = [...(hijas.get(c.s.nombre) ?? [])];
        const vistasH = new Set<Clase>();
        while (pila.length) {
          const h = pila.pop()!;
          if (vistasH.has(h)) continue;
          vistasH.add(h);
          const s = h.metodos.get(m);
          if (s && h.s.tipo !== "interfaz") impls.push({ c: h, s });
          else pila.push(...(hijas.get(h.s.nombre) ?? []));
        }
        if (impls.length) return impls;
        if (propio) return [{ c, s: propio }];
      }
      return [];
    };

    const tipoDeLocal = (l: LlamadaBase, nombre: string): string | null => {
      const ls = b.locales.filter((x) => x.desde === l.desde && x.nombre === nombre && x.linea <= l.linea);
      return ls.length ? ls[ls.length - 1]!.tipo : null;
    };

    /** El tipo (nombre corto) del receptor de una llamada, por lo que el código declara; `null` si no se sabe. */
    const tipoDeReceptor = (l: LlamadaBase, s: SimboloBase | undefined, propia: Clase | null): string | null => {
      const r = l.receptor!.replace(/^@/, "self.").replace(/^\$this->/, "this.");
      const partes = r.split(".");
      // Ruby: `X.new.metodo(...)` → una instancia de X.
      if (b.lenguaje === "ruby" && partes.length === 2 && partes[1] === "new" && clase(partes[0]!).length) return partes[0]!;
      const campoDe = (c: Clase | null, n: string) => c?.s.campos?.find((x) => x.nombre === n)?.tipo ?? null;
      if (RECEPTOR_PROPIO.has(r) || (s?.receptor && r === s.receptor)) return propia?.s.nombre ?? null;
      if (partes.length === 2 && (RECEPTOR_PROPIO.has(partes[0]!) || (s?.receptor && partes[0] === s.receptor))) {
        // El campo puede ser heredado de una base del repo (termina porque no repite clases).
        const vistas = new Set<Clase>();
        for (let c: Clase | null = propia; c && !vistas.has(c); c = (c.s.bases ?? []).flatMap((x) => clase(x))[0] ?? null) {
          vistas.add(c);
          const t = campoDe(c, partes[1]!);
          if (t) return t;
        }
        return null;
      }
      // `new X(...).m()` (Java, C#) o `X(...).m()` (Kotlin): el receptor es una instancia de X.
      const creado = /^new\s+([\w.]+)\s*(?:<[^>]*>)?\s*\(/.exec(r)?.[1] ?? (b.lenguaje === "kotlin" ? /^([A-Z]\w*)\s*\(/.exec(r)?.[1] : undefined);
      if (creado && clase(creado).length) return tipoUtil(creado);
      if (partes.length === 1) {
        const p = s?.params?.find((x) => x.nombre === r)?.tipo;
        if (p) return tipoUtil(p);
        const local = tipoDeLocal(l, r);
        if (local) return local;
        // Java, C# y Kotlin nombran sus campos sin `this.`.
        if (b.lenguaje !== "python" && b.lenguaje !== "go") {
          const t = campoDe(propia, r);
          if (t) return t;
        }
        if (clase(r).length) return r;
      }
      return null;
    };

    for (const l of b.llamadas) {
      if (!l.desde) continue;
      const s = simbolos.get(l.desde);
      const propia = s?.clase ? (claseDe.get(`${b.ruta}#${s.clase}`) ?? clase(s.clase)[0] ?? null) : s?.tipo === "clase" ? (claseDe.get(`${b.ruta}#${s.nombre}`) ?? null) : null;
      const destinos: Array<{ archivo: string; simbolo: string }> = [];
      let motivo: string | null = null;
      let candidatos: string[] | null = null;
      const aMetodos = (cs: Clase[], m: string) => {
        const hits = cs.flatMap((c) => metodoEn(c, m));
        const unicos = [...new Map(hits.map((h) => [`${h.c.base.ruta}#${h.s.nombre}`, h])).values()];
        if (unicos.length === 1) destinos.push({ archivo: unicos[0]!.c.base.ruta, simbolo: unicos[0]!.s.nombre });
        else if (unicos.length > 1) {
          motivo = `${cs[0]!.s.nombre} has ${unicos.length} implementations of ${m}: the code does not say which one`;
          candidatos = unicos.map((h) => h.s.nombre).sort(cmp);
        }
      };
      if (l.receptor === null) {
        // Llamada suelta: función del archivo, del paquete (Go), importada, método propio (Java, C#, Ruby, Kotlin) o constructor.
        const imp = nombresImportados.get(l.nombre);
        const local = funciones.get(b.ruta)?.get(l.nombre);
        if (local) destinos.push({ archivo: b.ruta, simbolo: local.nombre });
        else if (imp) {
          const f = funciones.get(imp.archivo)?.get(imp.nombre);
          const c = claseDe.get(`${imp.archivo}#${imp.nombre}`);
          if (f) destinos.push({ archivo: imp.archivo, simbolo: f.nombre });
          else if (c) aMetodos([c], "__init__");
        } else if (b.lenguaje === "go" || b.lenguaje === "kotlin") {
          const mismo = archivosDeCarpeta(dir(b.ruta)).flatMap((x) => {
            const f = funciones.get(x.ruta)?.get(l.nombre);
            return f && (b.lenguaje === "go" || x.modulo === b.modulo) ? [{ archivo: x.ruta, simbolo: f.nombre }] : [];
          });
          if (mismo.length === 1) destinos.push(mismo[0]!);
          else if (propia) aMetodos([propia], l.nombre);
        } else if (propia && b.lenguaje !== "python") aMetodos([propia], l.nombre);
        else if (b.lenguaje === "python" && clase(l.nombre).length) aMetodos(clase(l.nombre), "__init__");
      } else {
        const t = tipoDeReceptor(l, s, propia);
        if (t) {
          const cs = clase(t);
          if (cs.length) aMetodos(cs, l.nombre);
        } else {
          // Un módulo o paquete importado (`repo.find()`, `store.NewStore()`).
          const fs = modulosImportados.get(l.receptor);
          if (fs) {
            const hits = fs.flatMap((f) => {
              const fn = funciones.get(f)?.get(l.nombre);
              if (fn) return [{ archivo: f, simbolo: fn.nombre }];
              const c = claseDe.get(`${f}#${l.nombre}`);
              return c && c.metodos.has("__init__") ? [{ archivo: f, simbolo: `${l.nombre}.__init__` }] : [];
            });
            if (hits.length === 1) destinos.push(hits[0]!);
          }
        }
        if (!destinos.length && !candidatos && !t) {
          const cands = metodosPorNombre.get(l.nombre);
          // Ni el receptor ni su tipo están escritos, y el repo tiene métodos con ese nombre: hueco avisado.
          // El resultado de otra llamada (`session.query(User).get`) no se cuenta: sin tipos nunca se sabe qué devuelve, y
          // compararlo por nombre con los métodos del repo llenaría la cobertura de falsos huecos.
          if (cands?.size && !modulosImportados.has(l.receptor) && !l.receptor.includes("(")) {
            motivo = `the receiver ${l.receptor} has no declared type`;
            candidatos = [...cands].sort(cmp);
          }
        }
      }
      for (const d of destinos) {
        if (d.archivo === b.ruta && d.simbolo === l.desde) continue;
        if (invoca.some((i) => i.linea === l.linea && i.archivo === d.archivo && i.simbolo === d.simbolo && i.desde === l.desde)) continue;
        invoca.push({ desde: l.desde, archivo: d.archivo, simbolo: d.simbolo, linea: l.linea, ...(l.siFalla ? { siFalla: true as const } : {}) });
      }
      if (!destinos.length && candidatos) {
        const llamada = `${l.receptor ? `${l.receptor}.` : ""}${l.nombre}`;
        if (!sinResolver.some((x) => x.linea === l.linea && x.llamada === llamada)) sinResolver.push({ desde: l.desde, linea: l.linea, llamada, candidatos, ...(motivo ? { motivo } : {}) });
      }
    }

    importa.delete(b.ruta);
    const a: ArchivoCrudo = {
      lenguaje: b.lenguaje,
      ruta: b.ruta,
      simbolos: b.simbolos.map((s) => ({ linea: s.linea, nombre: s.nombre, tipo: s.tipo, fin: s.fin })).sort((x, y) => x.linea - y.linea || cmp(x.nombre, y.nombre)),
    };
    if (importa.size) a.importa = [...importa].sort(cmp);
    if (invoca.length) a.invoca = invoca.sort((x, y) => x.linea - y.linea || cmp(x.simbolo, y.simbolo));
    if (sinResolver.length) a.sinResolver = sinResolver;
    if (b.errores.length) a.lectura = b.errores.map((n) => ({ linea: n, tipo: "sintaxis" as const, detalle: "syntax error: the file was read partially (tree-sitter)" }));
    out.push(a);
  }
  return out.sort((x, y) => cmp(x.ruta, y.ruta));
}
