import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { beforeAll, describe, expect, it } from "vitest";
import { compile, readInputs, type Inputs } from "@flowbrain/core";
import { graphMap3d, renderViewer } from "../src/index.js";

const FIXTURE = resolve(dirname(fileURLToPath(import.meta.url)), "../../../fixtures/checkout");

let base: Inputs;
beforeAll(async () => {
  base = await readInputs(FIXTURE);
});

/** feat-checkout with `code` in the BFF, a feat-cart on the web and an extraction that connects both. */
function withFeatures(codeCheckout = "repo-shop:apps/bff/src/routes"): Inputs {
  const pages = base.pages.map((p) =>
    p.path === "product/feat-checkout.md" ? { ...p, content: p.content.replace("verified: 2026-11-15\n", `verified: 2026-11-15\ncode:\n  - ${codeCheckout}\n`) } : p,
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


describe("viewer: features, dependencies and 3D map", () => {
  it("the viewer embeds the features' cards", () => {
    const { graph, features: features } = compile(withFeatures());
    expect(renderViewer(graph, features)).toContain('"usesFeatures"');
  });

  it("the viewer embeds the dependencies and the map and impact views", () => {
    const { graph, features: features } = compile(withFeatures());
    const html = renderViewer(graph, features);
    expect(html).toContain('"dependencies":[[');
    expect(html).toContain('href="#/impact"');
    expect(html).toContain('href="#/graph"');
    expect(html).toContain("function impact(deps, origin)");
  });

  it("tests: their own layer on the 3D map, hanging from the feature they test, and a section in the card", () => {
    const { graph, features: features } = compile(withFeatures());
    const test = "repo-shop:apps/web/src/main.tsx";
    const withTests = features.map((f) => (f.id === "feat-carrito" ? { ...f, tests: [{ file: test, by: "location" as const, cases: [{ name: "suma un producto", line: 3 }, { name: "se vacía al pagar", line: 9 }] }] } : f));
    const m = graphMap3d(graph, withTests);
    expect(m.edges).toContainEqual([test, "feat-carrito", "test", 2]);
    expect(m.parents.feat[test]).toBe("feat-carrito");
    const html = renderViewer(graph, withTests);
    // The test file is drawn as type `test` (switched on and off separately); the others remain files.
    expect(html).toMatch(/"id":"repo-shop:apps\/web\/src\/main\.tsx"[^}]*"t":"test"/);
    expect(html).toContain('test: ["Tests", "Test", "Tests", "Test"]');
    expect(html).toContain("suma un producto");
    // An earlier build, without `tests` in the cards, can still be drawn.
    const old = features.map((f) => { const { tests: _t, ...rest } = f; return rest; }) as typeof features;
    expect(() => graphMap3d(graph, old)).not.toThrow();
    expect(renderViewer(graph, old)).not.toContain('"t":"test"');
  });

  it("the 3D map hangs endpoints, tables and files from their feature or their service", () => {
    const { graph, features: features } = compile(withFeatures());
    const m = graphMap3d(graph, features);
    const ep = "svc-bff:POST:/checkout", file = "repo-shop:apps/bff/src/routes/checkout.ts";
    expect(m.parents.feat[ep]).toBe("feat-checkout");
    expect(m.parents.svc[ep]).toBe("svc-bff");
    expect(m.parents.feat[file]).toBe(ep);
    expect(m.parents.feat["repo-shop:apps/web/src/main.tsx"]).toBe("feat-carrito");
    expect(m.parents.feat["repo-shop:apps/payments/src/main.ts"]).toBe("repo-shop");
    expect(m.parents.feat["table-payments"]).toBe("feat-checkout");
    expect(m.parents.svc["table-payments"]).toBe("db-shop");
    expect(m.parents.feat["svc-bff"]).toBe("repo-shop");
    // Calls are counted per endpoint and each relation appears once, with its times.
    expect(m.edges).toContainEqual(["svc-web", ep, "calls", 1]);
    expect(m.edges).toContainEqual(["feat-carrito", ep, "calls", 2]);
    expect(m.edges).toContainEqual([ep, file, "walk", 1]);
    expect(m.edges.filter((a) => a[0] === "svc-bff" && a[1] === ep && a[2] === "contains")).toHaveLength(1);
    const keys = m.edges.map((a) => a.slice(0, 3).join(" "));
    expect(new Set(keys).size).toBe(keys.length);
    expect([...keys].sort()).toEqual(keys);
    // Usage does not count contains or lives_in.
    expect(m.use["repo-shop"]).toBe(0);
    expect(m.use[ep]).toBe(m.edges.filter((a) => (a[0] === ep || a[1] === ep) && a[2] !== "contains").reduce((s, a) => s + a[3], 0));
    expect(m.use).not.toHaveProperty("contrato-svc-bff");
  });

});
