import { readdir, readFile, stat, writeFile } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { comparar, fmt, lineaBaseDe, precision, recall, sumar, type LineaBase, type ResultadoStack } from "./comparar.js";
import { medirStack, tienePerfil } from "./medir.js";
import { respuestasMcp } from "./golden.js";
import { leerVerdad, QUE_ES, TIPOS, type TipoRelacion } from "./verdad.js";

export * from "./verdad.js";
export * from "./medir.js";
export * from "./comparar.js";
export * from "./golden.js";

export const RAIZ_REPO = resolve(dirname(fileURLToPath(import.meta.url)), "../../..");
export const DIR_BANCO = join(RAIZ_REPO, "fixtures/banco");
export const ARCHIVO_LINEA_BASE = join(DIR_BANCO, "linea-base.json");

/** Los stacks del banco: cada carpeta de `fixtures/banco` con un `verdad.yaml`. */
export async function stacksDelBanco(dir = DIR_BANCO): Promise<string[]> {
  const out: string[] = [];
  for (const n of (await readdir(dir)).sort()) {
    if ((await stat(join(dir, n, "verdad.yaml")).catch(() => null))?.isFile()) out.push(n);
  }
  return out;
}

/** Corre todo el banco: cada stack sin perfil y, si trae uno, también con perfil. */
export async function correrBanco(opciones: { solo?: string[]; dir?: string } = {}): Promise<ResultadoStack[]> {
  const dir = opciones.dir ?? DIR_BANCO;
  const out: ResultadoStack[] = [];
  for (const s of await stacksDelBanco(dir)) {
    if (opciones.solo?.length && !opciones.solo.includes(s)) continue;
    const d = join(dir, s);
    const v = await leerVerdad(d);
    for (const conPerfil of (await tienePerfil(d)) ? [false, true] : [false]) {
      const m = await medirStack(d, v, { conPerfil });
      try {
        out.push(comparar(v, m.afirmado, conPerfil ? "perfil" : "base"));
      } finally {
        await m.limpiar();
      }
    }
  }
  return out;
}

/** Las respuestas del MCP de cada stack (sin perfil), para el golden de punta a punta. */
export async function goldenDelBanco(opciones: { solo?: string[]; dir?: string } = {}): Promise<Array<{ stack: string; dir: string; respuestas: Record<string, unknown> }>> {
  const dir = opciones.dir ?? DIR_BANCO;
  const out: Array<{ stack: string; dir: string; respuestas: Record<string, unknown> }> = [];
  for (const s of await stacksDelBanco(dir)) {
    if (opciones.solo?.length && !opciones.solo.includes(s)) continue;
    const d = join(dir, s);
    const m = await medirStack(d, await leerVerdad(d));
    try {
      out.push({ stack: s, dir: d, respuestas: await respuestasMcp(m) });
    } finally {
      await m.limpiar();
    }
  }
  return out;
}

export async function leerLineaBase(archivo = ARCHIVO_LINEA_BASE): Promise<LineaBase | null> {
  try {
    return JSON.parse(await readFile(archivo, "utf8")) as LineaBase;
  } catch {
    return null;
  }
}
export const escribirLineaBase = (rs: ResultadoStack[], archivo = ARCHIVO_LINEA_BASE) => writeFile(archivo, JSON.stringify(lineaBaseDe(rs), null, 2) + "\n");

const celda = (c: { tp: number; fp: number; fn: number }) => {
  if (c.tp + c.fp + c.fn === 0) return "·";
  return `${fmt(precision(c))} / ${fmt(recall(c))}`;
};

/**
 * La tabla que va al README: precisión / recall por stack (filas) y tipo de relación (columnas), más el total por tipo
 * (micro: suma de aciertos, falsos y faltantes de todos los stacks). `·`: el stack no tiene esa relación y FlowBrain no
 * afirmó ninguna. `—`: no hay nada que medir de ese lado (no afirmó nada, o no hay nada que encontrar).
 */
export function tablaMarkdown(rs: ResultadoStack[], modo: "base" | "perfil"): string {
  const filas = rs.filter((r) => r.modo === modo);
  if (!filas.length) return "";
  const tipos = TIPOS.filter((t) => filas.some((r) => r.tipos[t].tp + r.tipos[t].fp + r.tipos[t].fn > 0));
  const head = `| Stack | ${tipos.join(" | ")} |\n|---|${tipos.map(() => "---").join("|")}|`;
  const cuerpo = filas.map((r) => `| ${r.stack} | ${tipos.map((t) => celda(r.tipos[t])).join(" | ")} |`).join("\n");
  const total = `| **All** | ${tipos.map((t) => `**${celda(sumar(filas.map((r) => r.tipos[t])))}**`).join(" | ")} |`;
  return `${head}\n${cuerpo}\n${total}`;
}

/** Leyenda de los tipos, en inglés (la de castellano vive en el README.es). */
export const leyendaTipos = (tipos: readonly TipoRelacion[] = TIPOS) => tipos.map((t) => `- \`${t}\`: ${QUE_ES[t]}`).join("\n");
