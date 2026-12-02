import { cp, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, describe, expect, it } from "vitest";
import { hashExtractor, index } from "../src/index.js";
import { legacyOutput } from "../src/legacy-extractor-keys.js";

/**
 * Extractors written before the English rename (Spanish keys and values) keep working: their output is translated to the
 * current protocol before it is validated, the old approvals file still approves them and the old environment variable
 * still accepts running without a sandbox.
 */
const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "../../..");
const page = (id: string, type: string, extra: string[] = []) => ["---", `id: ${id}`, `type: ${type}`, `name: ${id}`, `summary: ${id}.`, ...extra, "---", `# ${id}`].join("\n") + "\n";
const REPO = "repo-inventory";
const EXTRACTOR = `extractors/${REPO}/10-inventory.mjs`;

const dirs: string[] = [];
afterAll(() => Promise.all(dirs.map((d) => rm(d, { recursive: true, force: true }))));

/** The inventory fixture's extractor, written with the old Spanish protocol (fixed lines: the fixture does not move). */
const LEGACY_EXTRACTOR = `console.log(JSON.stringify({
  simbolos: [
    { archivo: "app/main.py", nombre: "create_item", tipo: "funcion", linea: 8, fin: 10 },
    { archivo: "app/repo.py", nombre: "save_item", tipo: "funcion", linea: 4, fin: 5 },
  ],
  endpoints: [{ metodo: "POST", ruta: "/items", archivo: "app/main.py", linea: 7, handler: { archivo: "app/main.py", simbolo: "create_item" } }],
  invocaciones: [{ desde: { archivo: "app/main.py", simbolo: "create_item" }, hacia: { archivo: "app/repo.py", simbolo: "save_item" }, linea: 9 }],
  accesos: [{ archivo: "app/repo.py", linea: 5, tabla: "order_items", verbo: "escribe", columnas: ["sku"] }],
}));\n`;

async function mount() {
  const dir = await mkdtemp(join(tmpdir(), "brain-extractors-legacy-"));
  dirs.push(dir);
  const repo = join(dir, "inventory"), brain = join(dir, "brain");
  await cp(join(ROOT, "fixtures/extractors/inventory"), repo, { recursive: true });
  await mkdir(join(brain, "technology"), { recursive: true });
  await writeFile(join(brain, "technology", `${REPO}.md`), page(REPO, "repo"));
  await writeFile(join(brain, "technology", "svc-inventory.md"), page("svc-inventory", "svc", [`lives_in: [${REPO}]`, "entry_points:", "  startup: app/main.py"]));
  await writeFile(join(brain, "technology", "table-order-items.md"), page("table-order-items", "table", ["aliases: [order_items]"]));
  await mkdir(join(brain, "extractors", REPO), { recursive: true });
  await writeFile(join(brain, EXTRACTOR), LEGACY_EXTRACTOR);
  return { repo, brain };
}

describe("legacyOutput", () => {
  it("translates sections, keys and values of the old protocol and leaves the current one untouched", () => {
    const current = { symbols: [{ file: "a.go", name: "A", type: "method", line: 1 }], accesses: [{ file: "a.go", line: 2, table: "t", verb: "writes" }] };
    expect(legacyOutput(current)).toEqual(current);
    expect(
      legacyOutput({
        navegaciones: [{ archivo: "a.ts", linea: 3, desde: "P.go", ruta: "/x", tipo: "navega" }],
        eventos: [{ archivo: "a.ts", linea: 4, nombre: "pago.ok", direccion: "publica" }],
        efectos: [{ archivo: "a.ts", linea: 5, categoria: "almacenamiento", servicio: "S3", dependencia: "aws", llamada: "put" }],
        envuelve: [{ nombre: "Auth", rol: "guarda", alcance: "grupo", ruta: "/admin/*" }],
        quitar: [{ tipo: "si_falla", archivo: "a.go", desde: "S.c", linea: 6 }],
        invocaciones: [{ desde: { archivo: "a.go", simbolo: "E" }, hacia: { archivo: "b.go", simbolo: "C" }, linea: 1, despacho: { por: "0" }, liga: [{ por: "0", a: ["b.go#C"] }], si_falla: true }],
        esquema: [{ tabla: "t", archivo: "m.go", linea: 1, columnas: [{ nombre: "id", tipo: "int", pk: true, nulo: true }] }],
        llamadas: [{ archivo: "a.ts", linea: 1, metodo: "POST", ruta: "/x", request: { nota: "string" } }],
      }),
    ).toEqual({
      navigations: [{ file: "a.ts", line: 3, from: "P.go", path: "/x", type: "navigate" }],
      events: [{ file: "a.ts", line: 4, name: "pago.ok", direction: "publishes" }],
      effects: [{ file: "a.ts", line: 5, category: "storage", service: "S3", dependency: "aws", call: "put" }],
      wraps: [{ name: "Auth", role: "guard", scope: "group", path: "/admin/*" }],
      remove: [{ type: "on_failure", file: "a.go", from: "S.c", line: 6 }],
      invocations: [{ from: { file: "a.go", symbol: "E" }, toward: { file: "b.go", symbol: "C" }, line: 1, dispatch: { by: "0" }, binding: [{ by: "0", to: ["b.go#C"] }], on_failure: true }],
      schema: [{ table: "t", file: "m.go", line: 1, columns: [{ name: "id", type: "int", pk: true, nullable: true }] }],
      // what an extractor says about a payload shape is data, not protocol: its keys are not touched
      calls: [{ file: "a.ts", line: 1, method: "POST", path: "/x", request: { nota: "string" } }],
    });
  });
  it("when the English key is already there, the Spanish one is left alone", () => {
    expect(legacyOutput({ symbols: [{ file: "a", name: "A", line: 1 }], simbolos: [{ archivo: "b" }] })).toEqual({ symbols: [{ file: "a", name: "A", line: 1 }], simbolos: [{ archivo: "b" }] });
  });
});

describe("an extractor written with the old Spanish protocol", () => {
  it("is accepted and contributes the same as the English one (approved with the old approvals file)", async () => {
    const { repo, brain } = await mount();
    const sha256 = hashExtractor(await readFile(join(brain, EXTRACTOR)));
    await mkdir(join(brain, "_build"), { recursive: true });
    await writeFile(join(brain, "_build/extractores-aprobados.json"), JSON.stringify({ aprobados: { [`${REPO}/10-inventory.mjs`]: { sha256 } } }));
    const r = await index(repo, brain, { repo: REPO });
    expect(r.extractors[0]).toMatchObject({ rejected: 0, accepted: { symbols: 2, endpoints: 1, invocations: 1, accesses: 1 } });
    expect(r.edges.filter((a) => a.verb === "writes_to").map((a) => `${a.from} ${a.to} ${a.origin}`)).toEqual(["svc-inventory table-order-items extractor"]);
  });
  it("without any approval it does not run", async () => {
    const { repo, brain } = await mount();
    const r = await index(repo, brain, { repo: REPO });
    expect(r.extractors[0]!.blocked).toBe("unapproved");
    expect(r.edges.filter((a) => a.origin === "extractor")).toEqual([]);
  });
  it("the old environment variable still accepts running without a sandbox (and so does the new one)", async () => {
    const { repo, brain } = await mount();
    const refused = await index(repo, brain, { repo: REPO, extractors: { approve: true, platform: "linux", env: {} } });
    expect(refused.extractors[0]!.accepted.symbols).toBe(0);
    for (const name of ["FLOWBRAIN_EXTRACTORES_SIN_SANDBOX", "FLOWBRAIN_EXTRACTORS_NO_SANDBOX"]) {
      const r = await index(repo, brain, { repo: REPO, extractors: { approve: true, platform: "linux", env: { [name]: "1" } } });
      expect(r.extractors[0]!.notice ?? "").not.toMatch(/no sandbox/);
      expect(r.extractors[0]).toMatchObject({ rejected: 0, accepted: { symbols: 2 } });
    }
  });
});
