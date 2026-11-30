import { appendFile, cp, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { RUTA_APROBADOS } from "@flowbrain/parsers";
import { sincronizarDesdeMcp } from "../src/estado.js";
import { ejecutar } from "../src/main.js";

/**
 * Los extractores del proyecto desde la CLI: `flowbrain extractors` dice cuáles están aprobados en esta máquina,
 * `extractors approve` los aprueba, `--approve-extractors` aprueba al indexar a mano, y el `sync` del MCP
 * (`serve --sync`) nunca corre uno nuevo o cambiado.
 */
const RAIZ = resolve(dirname(fileURLToPath(import.meta.url)), "../../..");
const pagina = (id: string, tipo: string, extra: string[] = []) => ["---", `id: ${id}`, `tipo: ${tipo}`, `nombre: ${id}`, `resumen: ${id}.`, ...extra, "---", `# ${id}`].join("\n") + "\n";
const EXTRACTOR = "extractors/repo-inventario/10-inventario.mjs";

let dir: string, raiz: string, repo: string;
const brain = (...args: string[]) => ejecutar([...args, "--root", raiz], {}, dir);
const aprobados = async () => JSON.parse(await readFile(join(raiz, RUTA_APROBADOS), "utf8")) as { aprobados: Record<string, { sha256: string }> };

beforeAll(async () => {
  dir = await mkdtemp(join(tmpdir(), "brain-cli-extractores-"));
  raiz = join(dir, "brain");
  repo = join(dir, "inventario");
  await cp(join(RAIZ, "fixtures/extractores/inventario"), repo, { recursive: true });
  await mkdir(join(raiz, "technology"), { recursive: true });
  await writeFile(join(raiz, "technology", "repo-inventario.md"), pagina("repo-inventario", "repo"));
  await writeFile(join(raiz, "technology", "svc-inventario.md"), pagina("svc-inventario", "svc", ["vive_en: [repo-inventario]", "puntos_de_entrada:", "  arranque: app/main.py"]));
  await mkdir(join(raiz, "extractors/repo-inventario"), { recursive: true });
  await cp(join(RAIZ, "fixtures/extractores/inventario.mjs"), join(raiz, EXTRACTOR));
});
afterAll(() => rm(dir, { recursive: true, force: true }));

describe("flowbrain extractors", () => {
  it("sin aprobar: index no lo corre y avisa cómo aprobarlo; extractors lo lista como nuevo", async () => {
    const r = await brain("index", repo, "--repo", "repo-inventario");
    expect(r.codigo).toBe(0);
    expect(r.stdout).toContain("warning: extractor new or changed without approval: extractors/repo-inventario/10-inventario.mjs; approve it with `flowbrain extractors approve`");
    const l = await brain("extractors");
    expect(l.codigo).toBe(1);
    expect(l.stdout).toMatch(/extractors\/repo-inventario\/10-inventario\.mjs [0-9a-f]{12}: NEW, not approved: it does not run/);
    expect(l.stdout).toContain("1 without approval: read them and approve them with flowbrain extractors approve");
  });

  it("extractors approve guarda el hash y desde ahí corre", async () => {
    const a = await brain("extractors", "approve");
    expect(a.codigo).toBe(0);
    expect(a.stdout).toMatch(/approved 1 extractor\(s\):\n {2}extractors\/repo-inventario\/10-inventario\.mjs [0-9a-f]{12}/);
    expect((await brain("extractors")).stdout).toMatch(/: approved\n/);
    const r = await brain("index", repo, "--repo", "repo-inventario");
    expect(r.stdout).not.toContain("without approval");
    const c = JSON.parse(await readFile(join(raiz, "_build/contracts/svc-inventario.json"), "utf8")) as { fuente: string };
    expect(c.fuente).toBe("extractor");
    // La tabla que solo conoce el extractor se propone como página, pero no curada.
    expect((await brain("draft", repo, "--repo", "repo-inventario")).codigo).toBe(0);
    const t = await readFile(join(raiz, "_drafts/repo-inventario/technology/tabla-order-items.md"), "utf8");
    expect(t).toMatch(/^origen: extractor$/m);
  });

  it("el sync del MCP (serve --sync) nunca corre uno cambiado; el sync a mano con --approve-extractors sí lo aprueba", async () => {
    const antes = (await aprobados()).aprobados["repo-inventario/10-inventario.mjs"]!.sha256;
    await appendFile(join(raiz, EXTRACTOR), "\n// cambió con un git pull\n");
    const s = await sincronizarDesdeMcp(raiz, {});
    expect(s.repos.map((x) => x.reindexado)).toEqual([true]);
    expect(s.avisos?.join("\n")).toMatch(/without approval: extractors\/repo-inventario\/10-inventario\.mjs; an automatic reindex \(sync, serve --sync\) never runs it/);
    expect((await aprobados()).aprobados["repo-inventario/10-inventario.mjs"]!.sha256).toBe(antes);
    // Mientras tanto, lo que ya había (la salida aprobada) sigue en el índice.
    const c = JSON.parse(await readFile(join(raiz, "_build/contracts/svc-inventario.json"), "utf8")) as { endpoints: Array<{ ruta: string }> };
    expect(c.endpoints.map((e) => e.ruta)).toEqual(["/items"]);

    const m = await brain("sync", "--approve-extractors");
    expect(m.stdout).not.toContain("without approval");
    expect((await aprobados()).aprobados["repo-inventario/10-inventario.mjs"]!.sha256).not.toBe(antes);
  });
});
