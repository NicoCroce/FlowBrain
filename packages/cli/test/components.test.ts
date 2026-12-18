import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { lightBrain, crossBrainUses, type Graph } from "@flowbrain/core";
import { createMulti } from "@flowbrain/mcp";
import { readRepo, publishedPackages, tsParser } from "@flowbrain/parsers";
import { brainsData } from "@flowbrain/viewer";
import { createRegistry } from "../src/brains.js";
import { execute } from "../src/main.js";

/**
 * A design system in one repo and a front end that uses it in another: components are nodes, the screens that
 * draw them `use` them, and that holds within a brain and across brains (what usually happens: one repo per brain).
 */

let dir: string;
beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), "brain-comp-"));
});
afterEach(async () => {
  await rm(dir, { recursive: true, force: true });
});

const write = async (base: string, files: Record<string, string>) => {
  for (const [f, t] of Object.entries(files)) {
    await mkdir(join(base, f, ".."), { recursive: true });
    await writeFile(join(base, f), t);
  }
};

async function project(): Promise<string> {
  const p = join(dir, "shop");
  await mkdir(join(p, "ui/.git"), { recursive: true });
  await mkdir(join(p, "web/.git"), { recursive: true });
  await write(p, {
    "ui/package.json": '{ "name": "@shop/ui", "main": "src/index.ts", "dependencies": { "react": "18.0.0" } }',
    "ui/src/Boton.tsx": "export function Boton(props: { text: string }) {\n  return <button>{props.texto}</button>;\n}\n",
    "ui/src/Tarjeta.tsx": "export const Tarjeta = (props: { children?: unknown }) => <div>{props.children as never}</div>;\n",
    "ui/src/Boton.stories.tsx": "export const Primario = () => null;\n",
    "ui/src/index.ts": 'export { Boton } from "./Boton";\nexport { Tarjeta } from "./Tarjeta";\n',
    "web/package.json": '{\n  "name": "web",\n  "private": true,\n  "dependencies": {\n    "@shop/ui": "1.0.0",\n    "react-router-dom": "6.0.0"\n  }\n}\n',
    "web/src/paginas/Pedidos.tsx":
      'import { Boton, Tarjeta } from "@shop/ui";\nimport { Router } from "express";\n\nexport function Pedidos() {\n  void Router;\n  return (\n    <Tarjeta>\n      <Boton texto="Pedir" />\n    </Tarjeta>\n  );\n}\n',
    "web/src/paginas/Inicio.tsx": 'import { Tarjeta } from "@shop/ui";\nexport function Inicio() {\n  return <Tarjeta>hola</Tarjeta>;\n}\n',
    "web/src/App.tsx":
      'import { createBrowserRouter } from "react-router-dom";\nimport { Pedidos } from "./paginas/Pedidos";\nimport { Inicio } from "./paginas/Inicio";\n\nexport const router = createBrowserRouter([\n  { path: "/", element: <Inicio /> },\n  { path: "/pedidos", element: <Pedidos /> },\n]);\n',
  });
  return p;
}

async function indexed(split: boolean): Promise<{ p: string; reg: string }> {
  const p = await project();
  const reg = join(p, ".flowbrain");
  await mkdir(reg, { recursive: true });
  await createRegistry(reg, p, [join(p, "ui"), join(p, "web")], split);
  const r = await execute(["brains", "apply", "--root", reg], { FLOWBRAIN_COMMAND: "flowbrain" }, p, async () => "");
  expect(r.code, r.stderr).toBe(0);
  return { p, reg };
}

const graph = async (root: string) => JSON.parse(await readFile(join(root, "_build/graph.json"), "utf8")) as Graph;
const filesOf = async (root: string) => Promise.all(["repo-ui", "repo-web"].map((r) => readFile(join(root, "_build/files", `${r}.json`), "utf8").catch(() => "")).filter(Boolean));

describe("components across packages", () => {
  it("the parser notes what a library exports and what a screen draws from another package; classes are not", async () => {
    const p = await project();
    const ui = await tsParser.extract(readRepo(join(p, "ui")));
    const comps = ui.files.flatMap((a) => (a.components ?? []).map((c) => `${a.path}#${c.name}`));
    expect(comps).toEqual(["src/Boton.tsx#Boton", "src/Tarjeta.tsx#Tarjeta"]);
    const web = await tsParser.extract(readRepo(join(p, "web")));
    const uses = web.files.flatMap((a) => (a.usesPackages ?? []).map((u) => `${a.path}:${u.from}:${u.package}/${u.symbol}`));
    expect(uses).toEqual(["src/paginas/Inicio.tsx:Inicio:@shop/ui/Tarjeta", "src/paginas/Pedidos.tsx:Pedidos:@shop/ui/Tarjeta", "src/paginas/Pedidos.tsx:Pedidos:@shop/ui/Boton"]);
    // A front end that is not a library does not export components as graph pieces.
    expect(web.files.some((a) => a.components?.length)).toBe(false);
    expect(publishedPackages(readRepo(join(p, "web")))).toEqual([{ folder: "", manifest: "package.json", name: "web", dependsOn: [{ name: "@shop/ui", line: 5 }, { name: "react-router-dom", line: 6 }] }]);
  });

  it("a folder imported with an exact tsconfig alias is a library: its components and the screens that draw them", async () => {
    const p = join(dir, "app");
    await mkdir(join(p, "web/.git"), { recursive: true });
    await write(p, {
      "web/package.json": '{ "name": "web", "private": true, "dependencies": { "react-router-dom": "6.0.0" } }',
      "web/tsconfig.json": '{\n  // comentario\n  "compilerOptions": { "jsx": "react-jsx", "paths": { "@/*": ["./src/*"], "@app": ["./src"], "@ds": ["./ds/src"], "@ds/*": ["./ds/src/*"] } }\n}\n',
      "web/ds/src/Boton.tsx": "export function Boton() {\n  return <button />;\n}\nexport const COLORES = { to: 1 };\n",
      "web/ds/src/index.ts": 'export * from "./Boton";\n',
      "web/ds/src/Boton.page.tsx": "export function BotonPage() {\n  return null;\n}\n",
      "web/src/Inicio.tsx": 'import { Boton } from "@ds";\nexport function Inicio() {\n  return <Boton />;\n}\n',
      "web/src/App.tsx": 'import { createBrowserRouter } from "react-router-dom";\nimport { Inicio } from "./Inicio";\nexport const router = createBrowserRouter([{ path: "/", element: <Inicio /> }]);\n',
    });
    const repo = readRepo(join(p, "web"));
    const r = await tsParser.extract(repo);
    expect(r.files.flatMap((a) => (a.components ?? []).map((c) => `${a.path}#${c.name}`))).toEqual(["ds/src/Boton.tsx#Boton"]);
    expect(r.files.flatMap((a) => (a.usesPackages ?? []).map((u) => `${a.path}:${u.from}:${u.package}/${u.symbol}`))).toEqual(["src/Inicio.tsx:Inicio:@ds/Boton"]);
    // `@app` points to all of `src`: it is a shortcut, not a library.
    expect(publishedPackages(repo).filter((x) => x.manifest === "tsconfig.json")).toEqual([{ folder: "ds/src", manifest: "tsconfig.json", name: "@ds" }]);
    const reg = join(p, ".flowbrain");
    await mkdir(reg, { recursive: true });
    await createRegistry(reg, p, [join(p, "web")], false);
    const c = await execute(["brains", "apply", "--root", reg], { FLOWBRAIN_COMMAND: "flowbrain" }, p, async () => "");
    expect(c.code, c.stderr).toBe(0);
    const g = await graph(join(reg, (await import("node:fs")).readdirSync(reg).find((d) => !d.includes(".") && d !== "_build")!));
    const comp = g.nodes.find((n) => n.type === "component");
    expect(comp?.id).toMatch(/:component:Boton$/);
    expect(g.edges.some((e) => e.verb === "uses" && e.to === comp!.id && /:screen:\/$/.test(e.from))).toBe(true);
  });

  it("Vue: what the template draws counts; in a monorepo, a library from another workspace too", async () => {
    const p = join(dir, "mono");
    await write(p, {
      "package.json": '{ "name": "mono", "private": true, "workspaces": ["apps/*", "packages/*"] }',
      "packages/ui/package.json": '{ "name": "@mono/ui", "main": "src/index.ts" }',
      "packages/ui/src/Boton.vue": "<template><button><slot /></button></template>\n<script setup lang=\"ts\">\n</script>\n",
      "packages/ui/src/index.ts": 'export { default as Boton } from "./Boton.vue";\n',
      "apps/web/package.json": '{ "name": "@mono/web", "dependencies": { "@mono/ui": "workspace:*", "vue": "3.0.0" } }',
      "apps/web/src/Pedidos.vue": '<template><Boton>Pedir</Boton><Grafico /></template>\n<script setup lang="ts">\nimport { Boton } from "@mono/ui";\nimport { Chart } from "chart.js";\nimport Grafico from "vue-chart";\nnew Chart();\n</script>\n',
      "apps/web/src/Lista.tsx": 'import { Boton } from "../../../packages/ui/src";\nexport const Lista = () => <Boton />;\n',
    });
    const x = await tsParser.extract(readRepo(p));
    expect(x.files.flatMap((a) => (a.components ?? []).map((c) => `${a.path}#${c.name}`))).toEqual(["packages/ui/src/Boton.vue#Boton"]);
    const uses = x.files.flatMap((a) => (a.usesPackages ?? []).map((u) => `${a.path}:${u.from}:${u.package}/${u.symbol}`));
    // `Chart` is used as a value in the script: it is a class, not something the template draws.
    expect(uses).toEqual(["apps/web/src/Lista.tsx:Lista:@mono/ui/Boton", "apps/web/src/Pedidos.vue:Pedidos:@mono/ui/Boton", "apps/web/src/Pedidos.vue:Pedidos:vue-chart/Grafico"]);
  });

  it("an extractor declares components and uses for a language the parser does not read; what is not verified is discarded", async () => {
    const { p, reg } = await indexed(false);
    await write(p, { "web/lib/pedidos_page.dart": "class PedidosPage {\n  Widget build() {\n    return BotonPrimario();\n  }\n}\n" });
    await write(reg, {
      "shop/extractors/repo-web/dart.mjs": `console.log(JSON.stringify({
  symbols: [{ file: "lib/pedidos_page.dart", name: "PedidosPage.build", type: "method", line: 2, end: 4 }],
  uses: [
    { file: "lib/pedidos_page.dart", line: 3, package: "@shop/ui", symbol: "BotonPrimario", from: "PedidosPage.build" },
    { file: "lib/pedidos_page.dart", line: 1, package: "@shop/ui", symbol: "BotonPrimario" },
  ],
  components: [{ file: "lib/pedidos_page.dart", name: "Inventado", line: 2 }],
}));\n`,
    });
    const r = await execute(["brains", "apply", "--root", reg, "--approve-extractors"], { FLOWBRAIN_COMMAND: "flowbrain" }, p, async () => "");
    expect(r.code, r.stderr).toBe(0);
    const inf = JSON.parse(await readFile(join(reg, "shop/_build/extractors/repo-web.json"), "utf8")) as { extractors: Array<{ accepted: Record<string, number>; rejected: number; reasons: string[] }> };
    const e = inf.extractors[0]!;
    expect(e.accepted["uses"]).toBe(1);
    expect(e.rejected).toBe(2);
    expect(e.reasons.join("\n")).toMatch(/components: the name does not appear on that line[\s\S]*uses: the symbol does not appear on that line/);
    const files = JSON.parse(await readFile(join(reg, "shop/_build/files/repo-web.json"), "utf8")) as { files: Array<{ path: string; usesPackages?: unknown[] }> };
    expect(files.files.find((a) => a.path === "lib/pedidos_page.dart")?.usesPackages).toEqual([{ from: "PedidosPage.build", line: 3, package: "@shop/ui", symbol: "BotonPrimario" }]);
    // Indexing with an extractor takes over 5 s on a busy runner.
  }, 60_000);

  it("manifests of other languages say what each repo publishes and what it depends on", async () => {
    const p = join(dir, "multi");
    await write(p, {
      "go.mod": "module github.com/empresa/pagos\n\ngo 1.22\n\nrequire (\n\tgithub.com/empresa/comun v1.2.0\n)\n",
      "app/pubspec.yaml": "name: tienda_app\ndependencies:\n  flutter:\n    sdk: flutter\n  empresa_ui:\n    path: ../ui\n",
    });
    const repo = { ...readRepo(p), packages: ["app"] };
    expect(publishedPackages(repo)).toEqual([
      { folder: "", manifest: "go.mod", name: "github.com/empresa/pagos", dependsOn: [{ name: "github.com/empresa/comun", line: 6 }] },
      { folder: "app", manifest: "app/pubspec.yaml", name: "tienda_app", dependsOn: [{ name: "flutter", line: 3 }, { name: "empresa_ui", line: 5 }] },
    ]);
  });

  it("in one brain: a node per component, each screen uses those it draws and the front end depends on the library", async () => {
    const { reg } = await indexed(false);
    const g = await graph(join(reg, "shop"));
    expect(g.nodes.filter((n) => n.type === "component").map((n) => n.id)).toEqual(["svc-ui:component:Boton", "svc-ui:component:Tarjeta"]);
    const uses = g.edges.filter((e) => e.verb === "uses").map((e) => `${e.from} → ${e.to}`);
    expect(uses).toEqual(["svc-web:screen:/ → svc-ui:component:Tarjeta", "svc-web:screen:/pedidos → svc-ui:component:Boton", "svc-web:screen:/pedidos → svc-ui:component:Tarjeta"]);
    expect(g.edges.some((e) => e.verb === "depends_on" && e.from === "svc-web" && e.to === "svc-ui")).toBe(true);
    // Impact: changing the button reaches the screen that draws it.
    const r = await execute(["impact", "svc-ui:component:Boton", "--root", reg, "--brain", "shop"], {}, reg, async () => "");
    expect(r.stdout).toContain("svc-web:screen:/pedidos");
  });

  it("a back-end package published in its monorepo gives no components, and each package's pieces belong to its own service", async () => {
    const p = join(dir, "mono");
    await mkdir(join(p, ".git"), { recursive: true });
    await write(p, {
      "package.json": '{ "name": "mono", "private": true, "workspaces": ["packages/*"] }',
      // The server is published for the front end to import its types: it has `main`, like a library.
      "packages/api/package.json": '{ "name": "@mono/api", "main": "index.ts", "dependencies": { "express": "4.0.0" } }',
      "packages/api/index.ts": 'export * from "./src/orders.controller";\nexport * from "./src/orders.service";\n',
      "packages/api/src/orders.service.ts":
        'export class OrdersService {\n  all() {\n    return [];\n  }\n}\nexport const OrderStatus = { open: "open" };\nexport function BuildOrder() {\n  return {};\n}\nexport const OrdersQuery = sql`select 1`;\ndeclare const sql: (x: TemplateStringsArray) => string;\n',
      "packages/api/src/orders.controller.ts":
        'import { OrdersService } from "./orders.service";\n\nexport class BaseController {}\nexport class OrdersController extends BaseController {\n  list() {\n    return new OrdersService().all();\n  }\n}\n',
      "packages/api/src/server.ts":
        'import express from "express";\nimport { OrdersController } from "./orders.controller";\n\nconst app = express();\napp.get("/orders", (_req, res) => {\n  res.json(new OrdersController().list());\n});\napp.listen(3000);\n',
      // The design system: what it draws, also without markup when it says so (a styled element, a decorated class).
      "packages/ui/package.json": '{ "name": "@mono/ui", "main": "src/index.ts" }',
      "packages/ui/src/Button.tsx": "export function Button(props: { text: string }) {\n  return <button>{props.text}</button>;\n}\n",
      "packages/ui/src/Badge.tsx": "export const Badge = () => <span />;\nexport class BadgeStore {}\n",
      "packages/ui/src/styles.ts": 'declare const styled: { h1: (x: TemplateStringsArray) => unknown };\nexport const Title = styled.h1`font-size: 2rem;`;\nexport const Theme = { dark: true };\nexport class ThemeStore {}\n',
      "packages/ui/src/chip.ts": 'declare const customElement: (tag: string) => (c: unknown) => void;\n@customElement("x-chip")\nexport class Chip {}\n',
      "packages/ui/src/index.ts": 'export { Button } from "./Button";\nexport { Badge } from "./Badge";\nexport { Title } from "./styles";\n',
      "packages/web/package.json": '{\n  "name": "@mono/web",\n  "private": true,\n  "dependencies": {\n    "@mono/api": "workspace:*",\n    "@mono/ui": "workspace:*",\n    "react-router-dom": "6.0.0"\n  }\n}\n',
      "packages/web/src/Orders.tsx":
        'import { Button, Title } from "@mono/ui";\nimport { OrderStatus } from "@mono/api";\n\nexport function Orders() {\n  void fetch("/orders");\n  return (\n    <Title>\n      <Button text={OrderStatus.open} />\n    </Title>\n  );\n}\n',
      "packages/web/src/App.tsx": 'import { createBrowserRouter } from "react-router-dom";\nimport { Orders } from "./Orders";\n\nexport const router = createBrowserRouter([{ path: "/orders", element: <Orders /> }]);\n',
    });
    const x = await tsParser.extract(readRepo(p));
    expect(x.files.flatMap((a) => (a.components ?? []).map((c) => `${a.path}#${c.name}`))).toEqual(["packages/ui/src/Badge.tsx#Badge", "packages/ui/src/Button.tsx#Button", "packages/ui/src/chip.ts#Chip", "packages/ui/src/styles.ts#Title"]);
    // The server's classes are still pieces of the code index.
    const symbols = x.files.find((a) => a.path === "packages/api/src/orders.controller.ts")!.symbols.map((s) => s.name);
    expect(symbols).toEqual(expect.arrayContaining(["OrdersController", "OrdersController.list"]));

    const reg = join(p, ".flowbrain");
    await mkdir(reg, { recursive: true });
    await createRegistry(reg, p, [p], false);
    const c = await execute(["brains", "apply", "--root", reg], { FLOWBRAIN_COMMAND: "flowbrain" }, p, async () => "");
    expect(c.code, c.stderr).toBe(0);
    const g = await graph(join(reg, "mono"));
    // The draft of each service names its package's folder (`root: packages/api`): that folder is its root, not `packages`.
    expect(await readFile(join(reg, "mono/technology/svc-api.md"), "utf8")).toMatch(/entry_points:\n\s+root: packages\/api\n/);
    expect(g.nodes.filter((n) => n.type === "screen").map((n) => n.id)).toEqual(["svc-web:screen:/orders"]);
    expect(g.nodes.filter((n) => n.type === "endpoint").map((n) => n.id)).toEqual(["svc-api:GET:/orders"]);
    const comps = g.nodes.filter((n) => n.type === "component");
    expect(comps.map((n) => n.name)).toEqual(["Badge", "Button", "Chip", "Title"]);
    const uses = g.edges.filter((e) => e.verb === "uses").map((e) => `${e.from} → ${e.to.split(":").pop()}`);
    expect(uses).toEqual(["svc-web:screen:/orders → Button", "svc-web:screen:/orders → Title"]);
    // Every component is of the design system, none hangs from the server, and the only ones without a use are those nobody draws.
    expect(comps.every((n) => (n.attributes as { package: string }).package === "@mono/ui")).toBe(true);
    const joined = new Set(g.edges.filter((e) => e.verb === "uses").map((e) => e.to));
    expect(comps.filter((n) => !joined.has(n.id)).map((n) => n.name)).toEqual(["Badge", "Chip"]);
  });

  it("across brains: they are joined by package name, in the viewer, in the MCP's impact and in connections", async () => {
    const { reg } = await indexed(true);
    const brains = await Promise.all(
      ["ui", "web"].map(async (n) => ({ name: n, graph: await graph(join(reg, n)), files: await filesOf(join(reg, n)) })),
    );
    const light = brains.map((c) => lightBrain(c.name, c.graph, [], c.files));
    const u = crossBrainUses(light);
    expect(u.components.map((x) => `${x.from.screens.join(",")} → ${x.toward.brain}/${x.toward.component}`).sort()).toEqual([
      "svc-web:screen:/ → ui/svc-ui:component:Tarjeta",
      "svc-web:screen:/pedidos → ui/svc-ui:component:Boton",
      "svc-web:screen:/pedidos → ui/svc-ui:component:Tarjeta",
    ]);
    expect(u.dependencies.map((d) => `${d.from.brain}/${d.from.svc} → ${d.toward.brain}/${d.toward.node} (${d.toward.package}) ${d.from.evidence}`)).toEqual([
      "web/svc-web → ui/svc-ui (@shop/ui) repo-web:package.json#L5",
    ]);

    // Viewer: edges cross brains.
    const d = brainsData(brains.map((c) => ({ name: c.name, unreviewed: false, graph: c.graph, features: [] })), [], [], undefined, u);
    expect(d.edges.filter((e) => e.v === "uses").map((e) => `${e.s} → ${e.h}`)).toContain("web/svc-web:screen:/pedidos → ui/svc-ui:component:Boton");
    expect(d.map3d.edges.some((a) => a[0] === "web/svc-web" && a[1] === "ui/svc-ui" && a[2] === "depends_on")).toBe(true);

    // MCP: the component's impact reaches the screens of the other brain, without active communication.
    const m = createMulti(reg);
    const ui = await m.resolve("ui");
    const extra = await ui.annotate("impact", { piece: "svc-ui:component:Tarjeta" }, { piece: "svc-ui:component:Tarjeta", technical: [] });
    expect(extra["usedInOtherBrains"]).toEqual([{ brain: "web", components: ["svc-ui:component:Tarjeta"], features: [], screens: { total: 2, list: ["svc-web:screen:/", "svc-web:screen:/pedidos"] } }]);
    const web = await m.resolve("web");
    const webSide = (await web.annotate("screen", {}, { id: "svc-web:screen:/pedidos" })) as { usesFromOtherBrains?: { total: number } };
    expect(webSide.usesFromOtherBrains?.total).toBe(2);
    const withIt = (await m.connections("web")) as { byPackages?: Array<{ from: string; toward: string; components: number; screens: number }> };
    expect(withIt.byPackages).toEqual([{ from: "web/svc-web", toward: "ui/svc-ui", packages: ["@shop/ui"], components: 2, screens: 2, example: "repo-web:package.json#L5" }]);
  });
});
