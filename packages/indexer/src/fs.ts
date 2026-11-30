import { mkdir, readdir, readFile, writeFile } from "node:fs/promises";
import { basename, dirname, join, resolve } from "node:path";
import { cmp, escribirAtomico, leerEntradas, taparSecretos, type Progreso } from "@flowbrain/core";
import { indexar, type OpcionesExtractores } from "@flowbrain/parsers";
import { generarBorradores, type Borradores } from "./borrador.js";

/**
 * `flowbrain draft <repo>`: corre los parsers y escribe borradores en `_drafts/<repo>/`. No toca `_build/`,
 * `technology/` ni `product/`. Solo escribe archivos cuyo contenido cambió.
 */
export async function draftDir(rutaRepo: string, raizBrain: string, opciones: { repo?: string; progreso?: Progreso; extractores?: OpcionesExtractores } = {}): Promise<Borradores & { repo: string; escritos: string[] }> {
  const r = await indexar(rutaRepo, raizBrain, { ...opciones, permitirRepoNuevo: true });
  const { paginas } = await leerEntradas(raizBrain);
  const dirProducto = join(raizBrain, "_drafts/product");
  const nombres = (await readdir(dirProducto).catch(() => [] as string[])).filter((n) => n.endsWith(".md")).sort(cmp);
  const borradoresProducto = await Promise.all(nombres.map(async (n) => ({ ruta: `_drafts/product/${n}`, contenido: await readFile(join(dirProducto, n), "utf8") })));
  const b = generarBorradores(r, paginas, basename(resolve(rutaRepo)), borradoresProducto);
  const escritos: string[] = [];
  for (const ruta of Object.keys(b.archivos).sort(cmp)) {
    const destino = join(raizBrain, ruta);
    const previo = await readFile(destino, "utf8").catch(() => null);
    // Como el índice, un borrador nunca lleva un secreto evidente en claro.
    const contenido = taparSecretos(b.archivos[ruta]!);
    if (previo === contenido) continue;
    await escribirAtomico(destino, contenido);
    escritos.push(ruta);
  }
  return { ...b, repo: r.repo, escritos };
}
