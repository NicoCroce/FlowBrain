import { normalizarRelacion, TIPOS, type TipoRelacion, type Verdad } from "./verdad.js";
import type { Afirmado } from "./medir.js";

/** Aciertos, falsos positivos y faltantes de un tipo de relación en un stack. */
export interface Cuenta {
  tp: number;
  fp: number;
  fn: number;
}
export interface DetalleTipo extends Cuenta {
  falsos: string[];
  faltan: string[];
}
export interface ResultadoStack {
  stack: string;
  /** `base`: solo lo que FlowBrain lee (parsers y frameworks incluidos); `perfil`: con el perfil del proyecto del fixture. */
  modo: "base" | "perfil";
  tipos: Record<TipoRelacion, DetalleTipo>;
  /** Relaciones de la lista `no` (que no existen) que FlowBrain afirmó. */
  negativasAfirmadas: string[];
}

export function comparar(v: Verdad, afirmado: Afirmado, modo: "base" | "perfil"): ResultadoStack {
  const tipos = {} as Record<TipoRelacion, DetalleTipo>;
  for (const t of TIPOS) {
    const esperado = new Set(v[t].map((x) => normalizarRelacion(t, x)));
    const dicho = afirmado[t];
    const falsos = [...dicho].filter((x) => !esperado.has(x)).sort();
    const faltan = [...esperado].filter((x) => !dicho.has(x)).sort();
    tipos[t] = { tp: esperado.size - faltan.length, fp: falsos.length, fn: faltan.length, falsos, faltan };
  }
  const negativasAfirmadas = v.no.filter((n) => {
    const i = n.indexOf(":");
    const t = n.slice(0, i) as TipoRelacion;
    return afirmado[t].has(normalizarRelacion(t, n.slice(i + 1)));
  });
  return { stack: v.stack, modo, tipos, negativasAfirmadas };
}

/** Precisión: de lo afirmado, cuánto es cierto. `null` si no afirmó nada. */
export const precision = (c: Cuenta) => (c.tp + c.fp === 0 ? null : c.tp / (c.tp + c.fp));
/** Recall: de lo que existe, cuánto encontró. `null` si no hay nada que encontrar. */
export const recall = (c: Cuenta) => (c.tp + c.fn === 0 ? null : c.tp / (c.tp + c.fn));
export const sumar = (cs: Cuenta[]): Cuenta => cs.reduce((a, c) => ({ tp: a.tp + c.tp, fp: a.fp + c.fp, fn: a.fn + c.fn }), { tp: 0, fp: 0, fn: 0 });

/** Línea de base guardada en el repo: las cuentas por stack, modo y tipo. */
export interface LineaBase {
  version: 1;
  resultados: Record<string, Record<TipoRelacion, Cuenta>>;
}
export const claveResultado = (r: Pick<ResultadoStack, "stack" | "modo">) => `${r.stack} · ${r.modo}`;

export function lineaBaseDe(rs: ResultadoStack[]): LineaBase {
  const resultados: LineaBase["resultados"] = {};
  for (const r of [...rs].sort((a, b) => claveResultado(a).localeCompare(claveResultado(b)))) {
    resultados[claveResultado(r)] = Object.fromEntries(TIPOS.map((t) => [t, { tp: r.tipos[t].tp, fp: r.tipos[t].fp, fn: r.tipos[t].fn }])) as Record<TipoRelacion, Cuenta>;
  }
  return { version: 1, resultados };
}

/**
 * Lo que empeoró frente a la línea de base: precisión o recall que bajan (con 0,0005 de tolerancia por redondeo), más
 * falsos positivos con los mismos aciertos, o un stack que desapareció. Lo que mejora no es regresión, pero pide actualizar
 * la línea de base (`pnpm bench --actualizar`) para que el próximo cambio no pueda volver atrás sin que se note.
 */
export function regresiones(base: LineaBase, rs: ResultadoStack[]): string[] {
  const out: string[] = [];
  const ahora = lineaBaseDe(rs).resultados;
  for (const [clave, tipos] of Object.entries(base.resultados)) {
    const a = ahora[clave];
    if (!a) {
      out.push(`${clave}: missing from this run`);
      continue;
    }
    for (const t of TIPOS) {
      const antes = tipos[t];
      const hoy = a[t];
      if (!antes || !hoy) continue;
      const pa = precision(antes), ph = precision(hoy), ra = recall(antes), rh = recall(hoy);
      if (pa !== null && (ph === null ? hoy.tp + antes.tp > 0 && antes.tp > 0 : ph < pa - 0.0005)) out.push(`${clave} · ${t}: precision ${fmt(pa)} → ${fmt(ph)}`);
      if (ra !== null && rh !== null && rh < ra - 0.0005) out.push(`${clave} · ${t}: recall ${fmt(ra)} → ${fmt(rh)}`);
      if (pa === null && hoy.fp > 0) out.push(`${clave} · ${t}: ${hoy.fp} false positive(s) where there were none`);
    }
  }
  return out;
}

/** Lo que mejoró: para recordar actualizar la línea de base. */
export function mejoras(base: LineaBase, rs: ResultadoStack[]): string[] {
  const out: string[] = [];
  const ahora = lineaBaseDe(rs).resultados;
  for (const [clave, tipos] of Object.entries(ahora)) {
    const b = base.resultados[clave];
    if (!b) {
      out.push(`${clave}: new`);
      continue;
    }
    for (const t of TIPOS) {
      const antes = b[t], hoy = tipos[t];
      if (!antes) continue;
      if (antes.tp !== hoy.tp || antes.fp !== hoy.fp || antes.fn !== hoy.fn) out.push(`${clave} · ${t}: ${antes.tp}/${antes.fp}/${antes.fn} → ${hoy.tp}/${hoy.fp}/${hoy.fn} (tp/fp/fn)`);
    }
  }
  return out;
}

export const fmt = (x: number | null) => (x === null ? "—" : x.toFixed(2));
