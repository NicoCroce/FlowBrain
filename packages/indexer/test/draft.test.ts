import { cp, mkdir, mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { compileDir, parsePage, stringifyCanonical } from "@flowbrain/core";
import { writeIndex, index } from "@flowbrain/parsers";
import { draftDir, hostLabel, generateDrafts, PENDING_SUMMARY } from "../src/index.js";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "../../..");
const F = (p: string) => join(ROOT, "fixtures", p);

let dir: string;
let brain: string;
let clone: string;
beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), "brain-draft-"));
  brain = join(dir, "brain");
  clone = join(dir, "clones/shipments");
  await cp(F("repos/shipments"), clone, { recursive: true });
  await mkdir(join(brain, "technology"), { recursive: true });
});
afterEach(async () => {
  await rm(dir, { recursive: true, force: true });
});

const relations = async (path: string) => (parsePage(path, await readFile(path, "utf8")).data as { relations?: unknown[] }).relations ?? [];

describe("flowbrain draft over an almost empty brain", () => {
  beforeEach(async () => {
    await cp(F("shipments-brain/technology/svc-notifications.md"), join(brain, "technology/svc-notifications.md"));
  });

  it("proposes repo, svc, tables and externals, and writes only in _drafts/", async () => {
    const r = await draftDir(clone, brain);
    expect(r.repo).toBe("repo-shipments");
    expect(r.written).toEqual([
      // A layered back: each controller (and its resource) proposes a feature.
      "_drafts/product/feat-shipment.md",
      "_drafts/repo-shipments/PROMPT.md",
      "_drafts/repo-shipments/technology/ext-email.md",
      "_drafts/repo-shipments/technology/repo-shipments.md",
      "_drafts/repo-shipments/technology/svc-shipments.md",
      "_drafts/repo-shipments/technology/table-rates.md",
      "_drafts/repo-shipments/technology/table-shipments.md",
    ]);
    expect(await readdir(join(brain, "technology"))).toEqual(["svc-notifications.md"]);
    // readdir order is not promised (NTFS sorts `_` after letters).
    expect((await readdir(brain)).sort()).toEqual(["_drafts", "technology"]);
    expect(r.summary).toEqual({ pages: 6, relations: 4, questions: 4, tables: 2, externals: 1, queues: 0, features: 1 });
  });

  it("a table draft says which methods read or write it", async () => {
    await draftDir(clone, brain);
    const t = await readFile(join(brain, "_drafts/repo-shipments/technology/table-shipments.md"), "utf8");
    expect(t).toContain("## Who uses it");
    expect(t).toContain("- `ShipmentController.store @ repo-shipments:app/Http/Controllers/ShipmentController.php#L17` (writes)");
  });

  it("the draft relations are the hand-labeled edges, with evidence", async () => {
    await draftDir(clone, brain);
    const tags = JSON.parse(await readFile(F("repos/shipments.labels.json"), "utf8")) as { edges: Array<Record<string, unknown>> };
    const expected = tags.edges
      .map((a) => ({ verb: a.verb, target: a.to, ...(a.data ? { data: a.data } : {}), evidence: a.evidence, origin: a.origin }))
      .map((x) => stringifyCanonical(x))
      .sort();
    const real = (await relations(join(brain, "_drafts/repo-shipments/technology/svc-shipments.md"))).map((x) => stringifyCanonical(x)).sort();
    expect(real).toEqual(expected);
  });

  it("what is not resolved stays in Open questions, with evidence", async () => {
    await draftDir(clone, brain);
    const svc = await readFile(join(brain, "_drafts/repo-shipments/technology/svc-shipments.md"), "utf8");
    expect(svc).toContain("## Open questions\n\n- `calls` `GET ${env:TRACKING_URL}/track`: dynamic base");
    expect(svc).toContain("`repo-shipments:app/Services/Email.php#L21`");
    expect(svc).toContain(`summary: "${PENDING_SUMMARY}"`);
  });

  it("moved to technology/, index + compile pass and the graph has the edges", async () => {
    await draftDir(clone, brain);
    const d = join(brain, "_drafts/repo-shipments/technology");
    for (const f of await readdir(d)) await cp(join(d, f), join(brain, "technology", f));
    await writeIndex(brain, await index(clone, brain));
    const { outputs } = await compileDir(brain);
    const edges = outputs.graph.edges.filter((e) => e.from === "svc-shipments" && ["calls", "reads_from", "writes_to"].includes(e.verb)).map((e) => `${e.verb} ${e.to}`);
    expect(edges).toEqual(["calls ext-email", "calls svc-notifications", "reads_from table-rates", "writes_to table-shipments"]);
    // Once moved, a new draft proposes nothing that is already there.
    const other = await draftDir(clone, brain);
    expect(other.summary).toEqual({ pages: 1, relations: 0, questions: 1, tables: 0, externals: 0, queues: 0, features: 0 });
  });

  it("is deterministic and idempotent", async () => {
    const a = await draftDir(clone, brain);
    const b = await draftDir(clone, brain);
    expect(b.written).toEqual([]);
    // Drafts of features already written are not proposed again: they cover their code.
    const technical = (x: Record<string, string>) => Object.fromEntries(Object.entries(x).filter(([k]) => !k.startsWith("_drafts/product/")));
    expect(stringifyCanonical(technical(b.files))).toBe(stringifyCanonical(technical(a.files)));
  });
});

describe("flowbrain draft over existing pages", () => {
  beforeEach(async () => {
    await cp(F("shipments-brain/technology"), join(brain, "technology"), { recursive: true });
  });

  it("adds relations to the existing frontmatter without touching the rest", async () => {
    await draftDir(clone, brain);
    const original = await readFile(F("shipments-brain/technology/svc-shipments.md"), "utf8");
    const draft = await readFile(join(brain, "_drafts/repo-shipments/technology/svc-shipments.md"), "utf8");
    const fm = original.split("---\n")[1]!;
    expect(draft.startsWith(`---\n${fm}relations:\n  - {verb: calls, target: ext-email, evidence: "repo-shipments:app/Services/Email.php#L17", origin: parser}\n  - {verb: calls, target: svc-notifications, evidence: "repo-shipments:app/Services/Email.php#L19", origin: parser}\n  - {verb: reads_from, target: table-rates, data: Rate, evidence: "repo-shipments:app/Http/Controllers/ShipmentController.php#L19", origin: parser}\n  - {verb: writes_to, target: table-shipments, data: Shipment, evidence: "repo-shipments:app/Http/Controllers/ShipmentController.php#L20", origin: parser}\n`)).toBe(true);
    expect(await readdir(join(brain, "_drafts/repo-shipments/technology"))).toEqual(["svc-shipments.md"]);
  });

  it("keeps YAML comments, does not duplicate relations already written and replaces the questions section", async () => {
    const r = await index(clone, brain);
    const page = [
      "---",
      "id: svc-shipments",
      "type: svc",
      "name: Envíos",
      "summary: Crea envíos.",
      "lives_in: [repo-shipments] # comentario",
      "relations:",
      '  - { verb: calls, target: ext-email, evidence: "repo-shipments:app/Services/Email.php#L17", origin: curated }',
      "---",
      "# Envíos",
      "",
      "## Preguntas abiertas",
      "",
      "- vieja",
      "",
      "## Notas",
      "",
      "text",
      "",
    ].join("\n");
    const b = generateDrafts(r, [{ path: "technology/svc-shipments.md", content: page }], "envios");
    const t = b.files["_drafts/repo-shipments/technology/svc-shipments.md"]!;
    expect(t).toContain("lives_in: [repo-shipments] # comentario");
    expect(t.match(/target: ext-email/g)).toHaveLength(1);
    expect(t).not.toContain("- vieja");
    // The old section, with the Spanish title, is replaced: it is not left duplicated.
    expect(t.match(/## Open questions/g)).toHaveLength(1);
    expect(t).not.toContain("## Preguntas abiertas");
    expect(t).toContain("## Notas\n\ntext");
  });
});

describe("etiquetaHost", () => {
  it("takes the registrable label and discards internal hosts", () => {
    expect(hostLabel("api.pasarela.example")).toBe("pasarela");
    expect(hostLabel("platform.wyscout.com")).toBe("wyscout");
    expect(hostLabel("notificaciones")).toBeNull();
    expect(hostLabel("10.0.0.1")).toBeNull();
  });
});

describe("unidentified repo", () => {
  it("draft accepts a repo without a page; index does not", async () => {
    await writeFile(join(brain, "technology/.keep"), "");
    await expect(index(clone, brain)).rejects.toThrow(/could not identify repo/);
    expect((await draftDir(clone, brain)).repo).toBe("repo-shipments");
  });
});

describe("flowbrain draft: funcionalidades", () => {
  it("takes the children of features/, modules/ and domains/, except shared code", async () => {
    const { featureFolders, folderName } = await import("../src/index.js");
    expect(
      featureFolders([
        "src/features/payments/api.ts",
        "src/features/videoAnalysis/ui/Lista.tsx",
        "src/features/shared/x.ts",
        "src/features/_borrador/x.ts",
        "modules/billing/afip/repo.ts",
        "modules/billing/features/otra/x.ts",
        "shared/domain/brand/x.ts",
        "src/core/modules/positions/x.ts",
        "src/features/loose.ts",
      ]),
    ).toEqual(["modules/billing", "src/features/payments", "src/features/videoAnalysis"]);
    expect(folderName("videoAnalysis")).toBe("Video analysis");
    expect(folderName("premios-hi")).toBe("Premios hi");
  });

  it("without feature folders, takes the screens of pages/, screens/ or views/", async () => {
    const { featureFolders, technicalName } = await import("../src/index.js");
    expect(
      featureFolders(["src/pages/Login/Login.jsx", "src/pages/Agenda/index.jsx", "src/pages/components/Boton.jsx", "src/pages/suelta.jsx", "src/api/x.js"]),
    ).toEqual(["src/pages/Agenda", "src/pages/Login", "src/pages/suelta.jsx"]);
    // Vue or Flutter: views as loose files, without the technical suffix in the name.
    expect(featureFolders(["src/views/ReservasView.vue", "src/views/HomeView.vue", "src/views/index.ts", "lib/screens/pago_screen.dart"])).toEqual(["lib/screens/pago_screen.dart", "src/views/HomeView.vue", "src/views/ReservasView.vue"]);
    expect(["ReservasView.vue", "pago_screen.dart", "pagos.controller.ts", "Controller.php"].map(technicalName)).toEqual(["Reservas", "pago", "pagos", "Controller"]);
    // A layered back: each controller (not the base class).
    expect(featureFolders(["src/Controller/ReservaController.php", "src/Controller/Controller.php", "app/routes/pagos.js", "app/routes/index.js"])).toEqual(["app/routes/pagos.js", "src/Controller/ReservaController.php"]);
    // With feature folders, screen folders are not proposed separately.
    expect(featureFolders(["src/features/pagos/a.ts", "src/pages/Inicio/b.tsx"])).toEqual(["src/features/pagos"]);
  });

  it("proposes one feat per folder and merges the same folder of another repo into one", async () => {
    const { generateDrafts } = await import("../src/index.js");
    const r = (repo: string, paths: string[]) =>
      ({ repo, newRepo: false, edges: [], pending: [], services: [], files: { repo, files: paths.map((path) => ({ path, language: "ts", symbols: [] })) } }) as never;
    const front = generateDrafts(r("repo-front", ["src/features/reservas/a.ts", "src/features/pagos/b.ts"]), [], "front");
    expect(Object.keys(front.files).filter((k) => k.includes("product"))).toEqual(["_drafts/product/feat-pagos.md", "_drafts/product/feat-reservas.md"]);
    expect(front.summary.features).toBe(2);
    const previous = Object.entries(front.files).filter(([k]) => k.startsWith("_drafts/product/")).map(([path, content]) => ({ path, content }));
    const back = generateDrafts(r("repo-back", ["modules/reservas/c.ts"]), [], "back", previous);
    expect(back.summary.features).toBe(0);
    const bookings = back.files["_drafts/product/feat-reservas.md"]!;
    expect(bookings).toContain("  - repo-front:src/features/reservas\n  - repo-back:modules/reservas\n");
    // A second run does not duplicate the path.
    const other = generateDrafts(r("repo-back", ["modules/reservas/c.ts"]), [], "back", [{ path: "_drafts/product/feat-reservas.md", content: bookings }]);
    expect(other.files["_drafts/product/feat-reservas.md"]).toBeUndefined();
  });

  it("does not propose a folder whose subfolders already split other features", async () => {
    const { generateDrafts } = await import("../src/index.js");
    const repo = { repo: "repo-back", newRepo: false, edges: [], pending: [], services: [], files: { repo: "repo-back", files: ["modules/orders/pedidos.module.ts", "modules/orders/list/a.ts", "modules/orders/info/b.ts"].map((path) => ({ path, language: "ts", symbols: [] })) } } as never;
    const page = (id: string, code: string) => ({ path: `product/${id}.md`, content: `---\nid: ${id}\ntype: feat\nname: ${id}\nsummary: x\ncode:\n  - ${code}\n---\n# ${id}\n` });
    const one = generateDrafts(repo, [page("feat-lista", "repo-back:modules/orders/list")], "back");
    expect(one.summary.features).toBe(1);
    const both = generateDrafts(repo, [page("feat-lista", "repo-back:modules/orders/list"), page("feat-ficha", "repo-back:modules/orders/info")], "back");
    expect(both.summary.features).toBe(0);
  });
});
