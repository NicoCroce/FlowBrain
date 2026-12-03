import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { beforeAll, describe, expect, it } from "vitest";
import { NO_TABLE_NOTICE, layerOf, createWalker, compile, prune, pathOnly, CompileError, outputsContext, isWithin, graphDependencies, impact, impactOf, readInputs, serviceRoot, type Contract, type Inputs } from "../src/index.js";

const FIXTURE = resolve(dirname(fileURLToPath(import.meta.url)), "../../../fixtures/checkout");

let base: Inputs;
beforeAll(async () => {
  base = await readInputs(FIXTURE);
});

/** feat-checkout with `code` in the BFF, a feat-cart in the web and an extraction that connects both. */
function withFeatures(checkoutCode = "repo-shop:apps/bff/src/routes"): Inputs {
  const pages = base.pages.map((p) =>
    p.path === "product/feat-checkout.md" ? { ...p, content: p.content.replace("verified: 2026-11-15\n", `verified: 2026-11-15\ncode:\n  - ${checkoutCode}\n`) } : p,
  );
  pages.push({
    path: "product/feat-carrito.md",
    content: "---\nid: feat-carrito\ntype: feat\nname: Carrito\nsummary: El cliente arma el pedido.\ncode: [\"repo-shop:apps/web/src\"]\n---\n# Carrito\n\nArma el pedido.\n",
  });
  const extraction = {
    edges: [
      { data: null, from: "svc-web", endpoint: "svc-bff:POST:/checkout", evidence: "repo-shop:apps/web/src/api/checkout.ts#L8", to: "svc-bff", origin: "parser", verb: "calls" },
      { data: null, from: "svc-web", endpoint: "svc-bff:POST:/checkout", evidence: "repo-shop:apps/web/src/api/checkout.ts#L20", to: "svc-bff", origin: "parser", verb: "calls" },
      { data: "Pago", from: "svc-bff", endpoint: null, evidence: "repo-shop:apps/bff/src/routes/checkout.ts#L30", to: "table-payments", origin: "parser", verb: "writes_to" },
      { data: "Pago", from: "svc-payments", endpoint: null, evidence: "repo-shop:apps/payments/src/x.ts#L3", to: "table-payments", origin: "parser", verb: "reads_from" },
    ],
    pending: [],
    repo: "repo-shop",
    services: [],
  };
  return { ...base, pages: pages, extractions: [{ path: "_build/extraction/repo-shop.json", content: JSON.stringify(extraction) }] };
}

describe("features", () => {
  it("isWithin compares by whole folder, not by text prefix", () => {
    expect(isWithin("repo-a:src/features/pay/x.ts#L3", "repo-a:src/features/pay")).toBe(true);
    expect(isWithin("repo-a:src/features/payments/x.ts", "repo-a:src/features/pay")).toBe(false);
    expect(isWithin("repo-b:src/features/pay/x.ts", "repo-a:src/features/pay")).toBe(false);
  });

  it("a service's root is the common folder of its entry points", () => {
    expect(serviceRoot({ to: "apps/bff/src/main.ts", b: "apps/bff/src/routes/" })).toBe("apps/bff/src");
    expect(serviceRoot({ root: "." })).toBe("");
    expect(serviceRoot(undefined)).toBeNull();
    // `root` is the service's folder (what a draft writes), not a file in it: its parent is not the root.
    expect(serviceRoot({ root: "packages/server" })).toBe("packages/server");
    expect(serviceRoot({ root: "./packages/server/" })).toBe("packages/server");
    expect(serviceRoot({ raiz: "packages/server" })).toBe("packages/server");
    expect(serviceRoot({ root: "packages/server", startup: "packages/server/src/main.ts" })).toBe("packages/server");
    // Any other key is a file unless the repo has files under that path.
    expect(serviceRoot({ api: "apps/bff" })).toBe("apps");
    expect(serviceRoot({ api: "apps/bff" }, (path) => path === "apps/bff")).toBe("apps/bff");
  });

  it("code generates implements only from the monorepo service that contains the path", () => {
    const { graph } = compile(withFeatures());
    // The three `implements` toward checkout are written by hand (curated wins); the BFF's takes the evidence from the code.
    const impl = graph.edges.filter((e) => e.verb === "implements").map((e) => `${e.from}→${e.to} ${e.origin} ${e.evidence}`);
    expect(impl).toEqual([
      "svc-bff→feat-checkout curated repo-shop:apps/bff/src/routes",
      "svc-bff:POST:/checkout→feat-checkout parser repo-shop:apps/bff/src/routes/checkout.ts#L14",
      "svc-payments→feat-checkout curated null",
      "svc-web→feat-carrito parser repo-shop:apps/web/src",
      "svc-web→feat-checkout curated null",
    ]);
  });

  it("the card derives what it exposes, what it uses, what data it touches and what it relates to", () => {
    const { features: features, generated: generated } = compile(withFeatures());
    const cart = features.find((f) => f.id === "feat-carrito")!;
    const checkout = features.find((f) => f.id === "feat-checkout")!;
    expect(cart.uses).toEqual([{ endpoint: "svc-bff:POST:/checkout", evidence: "repo-shop:apps/web/src/api/checkout.ts#L20", to: "svc-bff", times: 2 }]);
    expect(cart.usesFeatures).toEqual(["feat-checkout"]);
    expect(checkout.usedBy).toEqual(["feat-carrito"]);
    expect(checkout.exposes).toEqual(["svc-bff:POST:/checkout"]);
    expect(checkout.data).toEqual([{ writes: 1, evidence: "repo-shop:apps/bff/src/routes/checkout.ts#L30", reads: 0, table: "table-payments" }]);
    expect(checkout.body).not.toContain("brain:backlinks");
    expect(generated["_build/features.json"]).toContain('"feat-carrito"');
  });

  it("code with an invalid format or in a page that is not feat fails", () => {
    expect(() => compile(withFeatures("repo-shop:apps/bff#L3"))).toThrow(CompileError);
    expect(() => compile(withFeatures("repo-noexiste:src"))).toThrow(/nonexistent repo/);
    const wrong = { ...base, pages: base.pages.map((p) => (p.path === "technology/svc-bff.md" ? { ...p, content: p.content.replace("lives_in:", "code: [\"repo-shop:apps\"]\nlives_in:") } : p)) };
    expect(() => compile(wrong)).toThrow(/code only applies to feat/);
  });

  it("the dependency model joins the technical graph with what the cards derive", () => {
    const { graph, features: features } = compile(withFeatures());
    const deps = graphDependencies(graph, features);
    expect(deps).toContainEqual(["feat-carrito", "feat-checkout", "uses", 1]);
    expect(deps).toContainEqual(["feat-carrito", "svc-bff:POST:/checkout", "calls", 2]);
    expect(deps).toContainEqual(["feat-checkout", "table-payments", "writes_to", 1]);
    expect(deps).toContainEqual(["svc-web", "svc-bff:POST:/checkout", "calls", 1]);
    expect(deps).toContainEqual(["feat-checkout", "svc-bff", "implements", 1]);
    expect(deps).toContainEqual(["table-payments", "db-shop", "lives_in", 1]);
    expect(deps.map((d) => d.slice(0, 3).join(" "))).toEqual([...deps.map((d) => d.slice(0, 3).join(" "))].sort());
  });

  it("impact walks backward by levels and says why", () => {
    const { graph, features: features } = compile(withFeatures());
    const deps = graphDependencies(graph, features);
    const levels = (id: string) => impact(deps, id).map((nv) => nv.map((x) => `${x.id}<${x.verb}<${x.via}`));
    expect(levels("table-payments")).toEqual([
      // This test's extraction says the BFF also writes to the table: it enters the graph even if its page does not declare it.
      ["feat-checkout<writes_to<table-payments", "svc-bff<writes_to<table-payments", "svc-payments<reads_from<table-payments"],
      ["ext-gateway<calls<svc-payments", "feat-carrito<uses<feat-checkout", "svc-web<calls<svc-bff"],
    ]);
    // implements is only followed from the origin: reaching svc-web by propagation does not drag its features along.
    expect(levels("svc-bff")).toEqual([["feat-checkout<implements<svc-bff", "svc-web<calls<svc-bff"], ["feat-carrito<uses<feat-checkout"]]);
    expect(levels("feat-carrito")).toEqual([]);
    expect(levels("no-existe")).toEqual([]);
  });

  it("layerOf classifies by suffix and, if not, by the deepest folder", () => {
    expect(layerOf("modules/billing/infrastructure/http/payment.controller.ts")).toBe("entry");
    expect(layerOf("modules/billing/payment/application/payment.service.ts")).toBe("logic");
    expect(layerOf("modules/billing/payment/domain/payment.ts")).toBe("domain");
    expect(layerOf("modules/billing/payment/infrastructure/persistence/payment.repository.ts")).toBe("data");
    expect(layerOf("app/Http/Controllers/ShipmentController.php")).toBe("entry");
    expect(layerOf("app/Models/Shipment.php")).toBe("domain");
    expect(layerOf("src/features/payments/ui/Planes.tsx")).toBe("interface");
    expect(layerOf("src/features/payments/hooks/usePlanes.ts")).toBe("logic");
    expect(layerOf("shared/infrastructure/external/http/outbound-http.ts")).toBe("data");
    // What cannot be determined is left without a layer, not forced into one (dec. 280).
    expect(layerOf("src/main.ts")).toBe("no_layer");
  });

  it("the card shows how it is built: walk of each endpoint with what it touches, and domain", () => {
    const e = withFeatures("repo-shop:apps/bff/src");
    const extra = { edges: [{ data: null, from: "svc-bff", endpoint: "svc-payments:POST:/payments", evidence: "repo-shop:apps/bff/src/clients/payments.ts#L11", to: "svc-payments", origin: "parser", verb: "calls" }], pending: [], repo: "repo-shop", services: [] };
    const { features: features } = compile({ ...e, extractions: [...e.extractions!, { path: "_build/extraction/zz.json", content: JSON.stringify(extra) }] });
    const f = features.find((x) => x.id === "feat-checkout")!;
    expect(f.walks).toEqual([
      {
        endpoint: "svc-bff:POST:/checkout",
        steps: [
          { symbol: "postCheckout", evidence: "repo-shop:apps/bff/src/routes/checkout.ts#L14", layer: "entry", level: 0, depth: 1, from: null, touches: [] },
          {
            symbol: "createPayment",
            evidence: "repo-shop:apps/bff/src/clients/payments.ts#L10",
            layer: "data",
            level: 1,
            depth: 2,
            from: "postCheckout",
            touches: [{ verb: "calls", to: "svc-payments", endpoint: "svc-payments:POST:/payments" }],
          },
        ],
      },
    ]);
    expect(f.domain).toEqual([]);
  });

  it("the walk omits loose functions that touch nothing nor lead to something that does, and hangs their children from the nearest visible step", () => {
    const p = (symbol: string, level: number, touches: number = 0) => ({ symbol: symbol, evidence: "repo-a:x.ts#L1", layer: "logic" as const, level: level, from: null, touches: Array.from({ length: touches }, () => ({ verb: "reads_from", to: "table-x", endpoint: null })) });
    const r = prune([p("Ctrl.get", 0), p("ayuda", 1), p("Svc.armar", 2), p("formatear", 3), p("formatear", 1), p("leerCrudo", 1, 1)]);
    expect(r.map((x) => `${x.level} ${x.symbol} <${x.from}`)).toEqual(["0 Ctrl.get <null", "1 Svc.armar <Ctrl.get", "1 leerCrudo <Ctrl.get"]);
    // On the way to something that touches (a hook between the screen and the API), the loose function is seen.
    const front = prune([p("Pantalla", 0), p("useGuardar", 1), p("api.guardar", 2, 1), p("formatear", 1)]);
    expect(front.map((x) => `${x.level} ${x.symbol} <${x.from}`)).toEqual(["0 Pantalla <null", "1 useGuardar <Pantalla", "2 api.guardar <useGuardar"]);
  });
  it("a screen's walk leaves only the root and the path to what touches data or services", () => {
    const p = (symbol: string, level: number, touches: number = 0) => ({ symbol: symbol, evidence: "repo-a:x.ts#L1", layer: "interface" as const, level: level, from: null, touches: Array.from({ length: touches }, () => ({ verb: "calls", to: "svc-b", endpoint: "svc-b:GET:/x" })) });
    const r = pathOnly([p("Pantalla", 0), p("analytics.track", 1), p("Provider.track", 2), p("useDatos", 1), p("api.get", 2, 1), p("Boton.render", 1)]);
    expect(r.map((x) => `${x.level} ${x.symbol}`)).toEqual(["0 Pantalla", "1 useDatos", "2 api.get"]);
  });
  it("a method repeated in the walk inherits what it touched the first time and is not marked as a gap", () => {
    const graph = { nodes: [], edges: [] } as unknown as Parameters<typeof createWalker>[0];
    const fileStructures = new Map([
      ["r:svc.ts", { symbols: [{ name: "Svc.a", type: "method", line: 1, end: 5 }, { name: "Svc.rec", type: "method", line: 6, end: 8 }, { name: "Svc.otro", type: "method", line: 9, end: 10 }], imports: [], invokes: [
        { from: "Svc.a", file: "pago.repository.ts", symbol: "Repo.find", line: 2 },
        { from: "Svc.a", file: "pago.repository.ts", symbol: "Repo.find", line: 3 },
        { from: "Svc.a", file: "svc.ts", symbol: "Svc.otro", line: 3 },
        { from: "Svc.otro", file: "pago.repository.ts", symbol: "Repo.find", line: 9 },
        { from: "Svc.a", file: "pago.repository.ts", symbol: "Repo.vacio", line: 4 },
        { from: "Svc.a", file: "svc.ts", symbol: "Svc.rec", line: 4 },
        { from: "Svc.rec", file: "svc.ts", symbol: "Svc.rec", line: 7 },
      ] }],
      ["r:pago.repository.ts", { symbols: [{ name: "Repo.find", type: "method", line: 1, end: 3 }, { name: "Repo.vacio", type: "method", line: 4, end: 5 }], imports: [], invokes: [{ from: "Repo.find", file: "pago.repository.ts", symbol: "Repo.find", line: 2 }] }],
    ]);
    const edges = [{ data: null, from: "svc-x", endpoint: null, evidence: "r:pago.repository.ts#L2", to: "table-x", origin: "parser", verb: "reads_from" }];
    const { steps: steps } = createWalker(graph, fileStructures, edges).fromSymbol("r:svc.ts", "Svc.a");
    expect(steps.map((p) => [p.level, p.symbol, p.touches.map((t) => t.to).join(","), p.repeats ?? "", p.notice ?? ""])).toEqual([
      [0, "Svc.a", "", "", ""],
      [1, "Repo.find", "table-x", "", ""],
      [2, "Repo.find", "", "cycle", ""],
      [1, "Svc.otro", "", "", ""],
      [2, "Repo.find", "table-x", "before", ""],
      [1, "Repo.vacio", "", "", NO_TABLE_NOTICE],
      [1, "Svc.rec", "", "", ""],
      [2, "Svc.rec", "", "cycle", ""],
    ]);
  });
  it("a step reached by event or queue carries the key in via", () => {
    const graph = { nodes: [], edges: [] } as unknown as Parameters<typeof createWalker>[0];
    const fileStructures = new Map([
      ["r:a.ts", { symbols: [{ name: "A.pedir", type: "method", line: 1, end: 3 }, { name: "A.mandar", type: "method", line: 4, end: 6 }], imports: [], invokes: [{ from: "A.pedir", file: "a.ts", symbol: "A.mandar", line: 2, via: "AVISO_JOB" }] }],
    ]);
    const { steps: steps } = createWalker(graph, fileStructures, []).fromSymbol("r:a.ts", "A.pedir");
    expect(steps.map((p) => `${p.level} ${p.symbol} ${p.via ?? ""}`)).toEqual(["0 A.pedir ", "1 A.mandar AVISO_JOB"]);
  });
});

describe("shared code, decisions and teams", () => {
  const page = (path: string, lines: string[]) => ({ path: path, content: ["---", ...lines, "---", "# x", ""].join("\n") });
  const withLib = (): Inputs => {
    const e = withFeatures();
    const pages = e.pages.map((p) =>
      p.path === "technology/table-payments.md" ? { ...p, content: p.content.replace("\n---\n", "\nbelongs_to: [team-cobros]\nrelations:\n  - { verb: decided_by, target: decision-pagos-idempotentes }\n---\n") } : p,
    );
    pages.push(
      page("technology/lib-clientes.md", ["id: lib-clientes", "type: lib", "name: Clientes HTTP", "summary: Clientes de otros servicios.", 'code: ["repo-shop:apps/bff/src/clients"]']),
      page("product/team-cobros.md", ["id: team-cobros", "type: team", "name: Cobros", "summary: Equipo de cobros."]),
      page("product/decision-pagos-idempotentes.md", ["id: decision-pagos-idempotentes", "type: decision", "name: Pagos idempotentes", "summary: Cada pago lleva una clave de idempotencia."]),
    );
    return { ...e, pages: pages };
  };

  it("a feature depends on the library whose code it imports; the library's impact reaches the feature", () => {
    const { graph, features: features } = compile(withLib());
    expect(graph.edges.filter((x) => x.to === "lib-clientes").map((x) => `${x.from} ${x.verb} · ${x.evidence}`)).toEqual(["feat-checkout depends_on · repo-shop:apps/bff/src/routes/checkout.ts"]);
    expect((graph.nodes.find((n) => n.id === "lib-clientes")!.attributes as { code: string[] }).code).toEqual(["repo-shop:apps/bff/src/clients"]);
    const levels = impact(graphDependencies(graph, features), "lib-clientes");
    expect(levels[0]!.map((x) => `${x.id}<${x.verb}`)).toEqual(["feat-checkout<depends_on"]);
  });

  it("impact brings the decisions that explain the piece and the teams that own it", () => {
    const e = withLib();
    const ctx = outputsContext(compile(e), e.contracts.map((c) => JSON.parse(c.content) as Contract), { files: e.files.map((a) => a.content), extractions: (e.extractions ?? []).map((x) => x.content) });
    const r = impactOf(ctx, { piece: "table-payments" }) as { decisions: unknown; teams: unknown };
    expect(r.decisions).toEqual([{ id: "decision-pagos-idempotentes", name: "Pagos idempotentes", summary: "Cada pago lleva una clave de idempotencia." }]);
    expect(r.teams).toEqual([{ team: "team-cobros", name: "Cobros", by: ["table-payments"] }]);
    // With nothing curated, the fields do not appear.
    expect(impactOf(ctx, { piece: "svc-bff" })).not.toHaveProperty("decisions");
  });

  it("code in a page that is neither feat nor lib fails", () => {
    const e = withLib();
    const pages = e.pages.map((p) => (p.path === "product/team-cobros.md" ? { ...p, content: p.content.replace("summary: Equipo de cobros.", 'summary: Equipo de cobros.\ncode: ["repo-shop:apps"]') } : p));
    expect(() => compile({ ...e, pages: pages })).toThrow(CompileError);
  });
});

describe("tests of a feature", () => {
  it("those that live in its code and those that, from another folder, import a file of its own are its", async () => {
    const { featureCards } = await import("../src/index.js");
    const node = (id: string, type: string) => ({ updated: null, aliases: [], attributes: {}, status: "active", id, name: id, origin: "parser", page: null, summary: null, technology: [], type: type, verified: null });
    const graph = { version: 1, nodes: [node("feat-pagos", "feat"), node("feat-envios", "feat")], edges: [] } as never;
    const arc = (imports: string[] = [], cases?: Array<{ name: string; line: number }>) => ({ symbols: [], imports: imports, invokes: [], ...(cases ? { cases: cases } : {}) });
    const structure = new Map([
      ["repo-a:src/pagos/cobrar.ts", arc()],
      ["repo-a:src/pagos/cobrar.test.ts", arc(["src/pagos/cobrar.ts"], [{ name: "cobra", line: 3 }, { name: "rechaza", line: 9 }])],
      ["repo-a:tests/e2e/pagos.spec.ts", arc(["src/pagos/cobrar.ts", "src/shipments/enviar.ts"], [{ name: "paga y envía", line: 5 }])],
      // It imports two payments files and one shipping file: it belongs to payments. And one inside payments that imports shipping is still payments.
      ["repo-a:src/pagos/reembolso.ts", arc()],
      ["repo-a:tests/e2e/reembolso.spec.ts", arc(["src/pagos/cobrar.ts", "src/pagos/reembolso.ts", "src/shipments/enviar.ts"], [{ name: "reembolsa", line: 2 }])],
      ["repo-a:src/pagos/con-envio.test.ts", arc(["src/shipments/enviar.ts"], [{ name: "cobra el envío", line: 2 }])],
      ["repo-a:tests/e2e/suelto.spec.ts", arc([], [{ name: "no es de nadie", line: 1 }])],
      ["repo-a:src/shipments/enviar.ts", arc()],
      ["repo-a:src/shipments/generado.test.ts", arc([], [])],
      // It imports a payments file, but is not a test: it does not count.
      ["repo-a:src/otros/uses.ts", arc(["src/pagos/cobrar.ts"])],
    ]);
    const feats = [{ id: "feat-pagos", code: ["repo-a:src/pagos"], body: "" }, { id: "feat-envios", code: ["repo-a:src/shipments"], body: "" }];
    const [shipments, payments] = featureCards(graph, feats as never, [], structure);
    expect(payments!.tests.map((t) => [t.file, t.by, t.cases.length])).toEqual([
      ["repo-a:src/pagos/cobrar.test.ts", "location", 2],
      ["repo-a:src/pagos/con-envio.test.ts", "location", 1],
      ["repo-a:tests/e2e/pagos.spec.ts", "imports", 1],
      ["repo-a:tests/e2e/reembolso.spec.ts", "imports", 1],
    ]);
    // A test without readable cases is still listed; the e2e that touches both equally belongs to both.
    expect(shipments!.tests.map((t) => [t.file, t.by, t.cases.length])).toEqual([
      ["repo-a:src/shipments/generado.test.ts", "location", 0],
      ["repo-a:tests/e2e/pagos.spec.ts", "imports", 1],
    ]);
    // Tests do not count as the feature's own files.
    expect(payments!.domain).toEqual([]);
  });
});
