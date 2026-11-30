import { randomBytes } from "node:crypto";
import { mkdir, open, readdir, readFile, rename, rm, stat, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { cmp } from "./canonical.js";
import { compile, huellaDeEntradas, type Entradas, type Fuente, type Salidas } from "./compile.js";
import { avisar, type Progreso } from "./progreso.js";
import { RUTA_VERIFICACION } from "./schema.js";

async function listar(raiz: string, dir: string, ext: string): Promise<Fuente[]> {
  let nombres: string[];
  try {
    nombres = await readdir(join(raiz, dir));
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === "ENOENT") return [];
    throw e;
  }
  const out: Fuente[] = [];
  for (const n of nombres.filter((x) => x.endsWith(ext)).sort(cmp)) {
    const ruta = `${dir}/${n}`;
    out.push({ ruta, contenido: await readFile(join(raiz, ruta), "utf8") });
  }
  return out;
}

export async function leerEntradas(raiz: string): Promise<Entradas> {
  return {
    paginas: [...(await listar(raiz, "product", ".md")), ...(await listar(raiz, "technology", ".md"))],
    contratos: await listar(raiz, "_build/contracts", ".json"),
    archivos: await listar(raiz, "_build/files", ".json"),
    extracciones: await listar(raiz, "_build/extraction", ".json"),
    verificacion: await readFile(join(raiz, RUTA_VERIFICACION), "utf8").then(
      (contenido) => ({ ruta: RUTA_VERIFICACION, contenido }),
      () => null,
    ),
  };
}

/**
 * Escribe un archivo de una vez: primero a un temporal al lado y después `rename`, que en el mismo sistema de archivos es
 * atómico. Un lector concurrente ve el archivo viejo o el nuevo, nunca uno a medio escribir (la auditoría midió 19 de
 * 1.225 lecturas de `graph.json` rotas mientras se compilaba; dec. 293).
 */
export async function escribirAtomico(destino: string, contenido: string): Promise<void> {
  await mkdir(dirname(destino), { recursive: true });
  const tmp = `${destino}.${process.pid}.${randomBytes(4).toString("hex")}.tmp`;
  try {
    await writeFile(tmp, contenido, "utf8");
    await rename(tmp, destino);
  } catch (e) {
    await rm(tmp, { force: true });
    throw e;
  }
}

/** Archivo de bloqueo de un cerebro mientras se reindexa y compila (`sync`). */
export const ARCHIVO_BLOQUEO = "_build/.lock";

const vivo = (pid: number) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch (e) {
    return (e as NodeJS.ErrnoException).code === "EPERM";
  }
};

/**
 * Toma el bloqueo del cerebro (`_build/.lock`, con el PID): si otro proceso vivo lo tiene, espera hasta `esperaMs` y
 * después falla diciendo quién lo tiene. Un bloqueo de un proceso que ya no existe se toma igual. Devuelve cómo soltarlo.
 */
export async function bloquearCerebro(raiz: string, esperaMs = 120_000): Promise<() => Promise<void>> {
  const ruta = join(raiz, ARCHIVO_BLOQUEO);
  await mkdir(dirname(ruta), { recursive: true });
  const hasta = Date.now() + esperaMs;
  for (;;) {
    try {
      const f = await open(ruta, "wx");
      await f.writeFile(String(process.pid));
      await f.close();
      return () => rm(ruta, { force: true });
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code !== "EEXIST") throw e;
    }
    const dueño = Number((await readFile(ruta, "utf8").catch(() => "")).trim());
    const edad = await stat(ruta).then((s) => Date.now() - s.mtimeMs, () => 0);
    // Sin PID legible (recién creado) se espera; con un PID muerto, o el mismo proceso (reentrada), se toma.
    if ((Number.isInteger(dueño) && dueño > 0 && (!vivo(dueño) || dueño === process.pid)) || (!dueño && edad > 5_000)) {
      await rm(ruta, { force: true });
      continue;
    }
    if (Date.now() > hasta) throw new Error(`another FlowBrain process (pid ${dueño || "?"}) is indexing or compiling this brain (${ruta}); wait for it to finish, or delete the file if that process no longer exists`);
    await new Promise((r) => setTimeout(r, 100));
  }
}

/**
 * Si el grafo compilado no corresponde a lo que hay hoy en el índice y las páginas, por qué (en inglés, para `avisos`);
 * `null` si está al día. Un grafo sin huella lo compiló un FlowBrain anterior a la 0.12.
 */
export async function grafoDesactualizado(raiz: string, graph: { entradas?: string }): Promise<string | null> {
  if (!graph.entradas) return "the graph was compiled by an older FlowBrain and cannot tell whether it matches the index: run `flowbrain compile`";
  const ahora = huellaDeEntradas(await leerEntradas(raiz));
  return ahora === graph.entradas ? null : "the graph does not match the index or the pages: the last `flowbrain compile` failed or was not run after indexing, so answers come from an older graph (run `flowbrain compile` and fix what it reports)";
}

/** Escribe salidas y páginas; solo toca archivos cuyo contenido cambió. Devuelve las rutas escritas. */
export async function escribirSalidas(raiz: string, s: Salidas): Promise<string[]> {
  const escritos: string[] = [];
  const todo = { ...s.generados, ...s.paginas };
  for (const ruta of Object.keys(todo).sort(cmp)) {
    const destino = join(raiz, ruta);
    const nuevo = todo[ruta]!;
    let previo: string | null = null;
    try {
      previo = await readFile(destino, "utf8");
    } catch {
      previo = null;
    }
    if (previo === nuevo) continue;
    await escribirAtomico(destino, nuevo);
    escritos.push(ruta);
  }
  return escritos;
}

/**
 * `flowbrain compile`: lee, compila y escribe. `extra` agrega salidas derivadas que no son del núcleo (el visor, que
 * vive en su propio paquete).
 */
export async function compileDir(raiz: string, extra?: (s: Salidas) => Promise<Record<string, string>> | Record<string, string>, progreso?: Progreso): Promise<{ salidas: Salidas; escritos: string[] }> {
  avisar(progreso, { etapa: "compilar" });
  const salidas = compile(await leerEntradas(raiz));
  if (extra) Object.assign(salidas.generados, await extra(salidas));
  return { salidas, escritos: await escribirSalidas(raiz, salidas) };
}
