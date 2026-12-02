import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { loadContext, compileDir, screen, walk, type Context } from "@flowbrain/core";
import { writeIndex, index } from "../src/index.js";
import { fileRoute, type RoutesFolder } from "../src/file-routes.js";

/** One fixture per framework in `fixtures/screens/<framework>`; the brain is built in a temporary directory. */
const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "../../..");
const page = (id: string, type: string, extra: string[] = []) => ["---", `id: ${id}`, `type: ${type}`, `name: ${id}`, `summary: ${id}.`, ...extra, "---", `# ${id}`].join("\n") + "\n";

const dirs: string[] = [];
afterAll(() => Promise.all(dirs.map((d) => rm(d, { recursive: true, force: true }))));

/** Indexes the fixture against a brain with a repo and a `svc-web` service; returns the compiled context. */
async function mount(framework: string): Promise<Context> {
  const brain = await mkdtemp(join(tmpdir(), `brain-screens-${framework}-`));
  dirs.push(brain);
  const repo = `repo-${framework}`;
  await mkdir(join(brain, "technology"), { recursive: true });
  await writeFile(join(brain, "technology", `${repo}.md`), page(repo, "repo"));
  await writeFile(join(brain, "technology", "svc-web.md"), page("svc-web", "svc", [`lives_in: [${repo}]`]));
  const r = await index(join(ROOT, "fixtures/screens", framework), brain);
  await writeIndex(brain, r);
  await compileDir(brain);
  return loadContext(brain);
}

/** Graph screens: route and evidence of where it is declared. */
const paths = (ctx: Context) =>
  ctx.graph.nodes
    .filter((n) => n.type === "screen")
    .map((n) => `${String(n.attributes["path"])} ${String(n.attributes["evidence"])}`)
    .sort();
const endpoints = (ctx: Context) => ctx.graph.nodes.filter((n) => n.type === "endpoint").map((n) => n.id).sort();
const ver = (ctx: Context, path: string) => {
  const r = screen(ctx, { path, budget_tokens: null });
  return { component: r.component, wrappedIn: r.wrappedIn.map((e) => e.component), goesTo: r.goesTo.map((v) => v.to), callsBackend: r.callsBackend, walk: r.walk.map((p) => p.symbol) };
};
const serves = (ctx: Context, ep: string) => (walk(ctx, { from: ep, budget_tokens: null }) as { steps: Array<{ symbol: string; ev: string }> }).steps.map((p) => `${p.symbol} ${p.ev}`)[0];

describe("file-based routes: segments", () => {
  const c = (framework: RoutesFolder["framework"], dir: string): RoutesFolder => ({ framework, package: "", dir });
  const none = () => false;
  it("dynamic, optional, groups, slots, index, private and interceptors", () => {
    expect(fileRoute(c("next-pages", "pages"), "pages/blog/[...slug].tsx", none)).toMatchObject({ class: "screen", path: "/blog/{slug}" });
    expect(fileRoute(c("next-pages", "pages"), "pages/docs/[[...opt]].tsx", none)).toMatchObject({ path: "/docs/{opt}", noOptional: "/docs" });
    expect(fileRoute(c("next-pages", "pages"), "pages/_app.tsx", none)).toBeNull();
    expect(fileRoute(c("next-pages", "pages"), "pages/api/x/[id].ts", none)).toMatchObject({ class: "api", path: "/api/x/{id}" });
    expect(fileRoute(c("next-app", "app"), "app/(mkt)/prices/page.tsx", none)).toMatchObject({ class: "screen", path: "/prices" });
    expect(fileRoute(c("next-app", "app"), "app/_lib/page.tsx", none)).toBeNull();
    expect(fileRoute(c("next-app", "app"), "app/fotos/(..)photo/page.tsx", none)).toBeNull();
    expect(fileRoute(c("next-app", "app"), "app/fotos/Card.tsx", none)).toBeNull();
    expect(fileRoute(c("next-app", "app"), "app/fotos/route.ts", none)).toBeNull();
    expect(fileRoute(c("nuxt", "pages"), "pages/clubes/_id/index.vue", none)).toMatchObject({ path: "/clubes/{id}" });
    expect(fileRoute(c("nuxt", "pages"), "pages/[[page]].vue", none)).toMatchObject({ path: "/{page}", noOptional: "/" });
    expect(fileRoute(c("sveltekit", "src/routes"), "src/routes/(app)/[id=entero]/+page.svelte", none)).toMatchObject({ path: "/{id}" });
    expect(fileRoute(c("sveltekit", "src/routes"), "src/routes/+error.svelte", none)).toBeNull();
    expect(fileRoute(c("sveltekit", "src/routes"), "src/routes/+page.server.ts", none)).toBeNull();
    expect(fileRoute(c("expo-router", "app"), "app/(tabs)/index.web.tsx", none)).toMatchObject({ class: "screen", path: "/" });
    expect(fileRoute(c("expo-router", "app"), "app/+html.tsx", none)).toBeNull();
  });
});

describe("file-based screens: Next pages/", () => {
  let ctx: Context;
  beforeAll(async () => (ctx = await mount("next-pages")));

  it("one screen per pages/ file, without _app, _document or api/; the optional one is valid also without the segment", () => {
    expect(paths(ctx)).toEqual([
      "/ repo-next-pages:pages/index.tsx#L3",
      "/docs repo-next-pages:pages/docs/[[...slug]].tsx#L1",
      "/docs/{slug} repo-next-pages:pages/docs/[[...slug]].tsx#L1",
      "/orders repo-next-pages:pages/orders/index.tsx#L8",
      "/orders/{id} repo-next-pages:pages/orders/[id].tsx#L6",
    ]);
  });

  it("the screen reaches its calls (also those of getServerSideProps), goes where it navigates and _app wraps it", () => {
    expect(ver(ctx, "/orders")).toEqual({
      component: "Orders @ repo-next-pages:pages/orders/index.tsx#L8",
      wrappedIn: ["App @ repo-next-pages:pages/_app.tsx#L1"],
      goesTo: ["/orders/{id}"],
      callsBackend: ["svc-web:GET:/api/orders"],
      walk: ["Orders", "loadOrders"],
    });
    // Unnamed `export default function ()`: the file's `default` symbol.
    expect(ver(ctx, "/orders/{id}")).toMatchObject({ component: "default @ repo-next-pages:pages/orders/[id].tsx#L6", callsBackend: ["svc-web:GET:/api/orders/{id}"], walk: ["default", "getServerSideProps"] });
    expect(ver(ctx, "/").goesTo).toEqual(["/orders"]);
  });

  it("pages/api are endpoints served by their handler; the method comes from the code, or GET and POST if it is not fixed", () => {
    expect(endpoints(ctx)).toEqual(["svc-web:GET:/api/orders", "svc-web:GET:/api/orders/{id}", "svc-web:POST:/api/orders", "svc-web:POST:/api/orders/{id}"]);
    expect(serves(ctx, "svc-web:POST:/api/orders")).toBe("handler repo-next-pages:pages/api/orders/index.ts#L5");
  });
});

describe("file-based screens: Next app/", () => {
  let ctx: Context;
  beforeAll(async () => (ctx = await mount("next-app")));

  it("page.tsx is the screen; groups and slots add no segment; private, interceptor and loading files are not screens", () => {
    expect(paths(ctx)).toEqual([
      "/ repo-next-app:src/app/page.tsx#L3",
      "/login repo-next-app:src/app/@modal/login/page.tsx#L1",
      "/products/{id} repo-next-app:src/app/(shop)/products/[id]/page.tsx#L6",
    ]);
  });

  it("the layouts above wrap it, from the outside in, and it reaches the route.ts endpoint", () => {
    expect(ver(ctx, "/products/{id}")).toEqual({
      component: "Product @ repo-next-app:src/app/(shop)/products/[id]/page.tsx#L6",
      wrappedIn: ["RootLayout @ repo-next-app:src/app/layout.tsx#L1", "ShopLayout @ repo-next-app:src/app/(shop)/layout.tsx#L1"],
      goesTo: [],
      callsBackend: ["svc-web:GET:/api/products/{id}"],
      walk: ["Product", "product"],
    });
    expect(serves(ctx, "svc-web:GET:/api/products/{id}")).toBe("GET repo-next-app:src/app/api/products/[id]/route.ts#L1");
  });
});

describe("file-based screens: Nuxt", () => {
  let ctx: Context;
  beforeAll(async () => (ctx = await mount("nuxt")));

  it("each .vue in pages/ is a screen; `_slug` (Nuxt 2) is a parameter; a parent with index/ stops being a screen", () => {
    expect(paths(ctx)).toEqual([
      "/ repo-nuxt:pages/index.vue#L1",
      "/legacy/{slug} repo-nuxt:pages/legacy/_slug.vue#L1",
      "/users repo-nuxt:pages/users/index.vue#L1",
      "/users/{id} repo-nuxt:pages/users/[id].vue#L1",
    ]);
  });

  it("the parent `users.vue` wraps its children, which reach the server/api endpoints", () => {
    expect(ver(ctx, "/users/{id}")).toEqual({
      component: "usersId @ repo-nuxt:pages/users/[id].vue#L1",
      wrappedIn: ["users @ repo-nuxt:pages/users.vue#L1"],
      goesTo: [],
      callsBackend: ["svc-web:GET:/api/users/{id}"],
      walk: ["usersId", "load"],
    });
    expect(ver(ctx, "/users").callsBackend).toEqual(["svc-web:POST:/api/users"]);
    expect(ver(ctx, "/").goesTo).toEqual(["/users"]);
  });

  it("server/api: the method comes from the name (`[id].get.ts`) and the file's `defineEventHandler` serves it", () => {
    expect(endpoints(ctx)).toEqual(["svc-web:GET:/api/users/{id}", "svc-web:POST:/api/users"]);
    expect(serves(ctx, "svc-web:GET:/api/users/{id}")).toBe("default repo-nuxt:server/api/users/[id].get.ts#L3");
  });
});

describe("file-based screens: SvelteKit", () => {
  let ctx: Context;
  beforeAll(async () => (ctx = await mount("sveltekit")));

  it("+page.svelte is the screen; +error is not; `[[section]]` is valid with and without the segment", () => {
    expect(paths(ctx)).toEqual([
      "/ repo-sveltekit:src/routes/+page.svelte#L1",
      "/blog/{slug} repo-sveltekit:src/routes/blog/[slug]/+page.svelte#L1",
      "/settings repo-sveltekit:src/routes/(app)/settings/[[section]]/+page.svelte#L1",
      "/settings/{section} repo-sveltekit:src/routes/(app)/settings/[[section]]/+page.svelte#L1",
    ]);
  });

  it("the `load` in +page.ts is part of the screen (with the `fetch` it receives), and +server.ts is the endpoint", () => {
    expect(ver(ctx, "/blog/{slug}")).toEqual({
      component: "slugPage @ repo-sveltekit:src/routes/blog/[slug]/+page.svelte#L1",
      wrappedIn: ["routesLayout @ repo-sveltekit:src/routes/+layout.svelte#L1"],
      goesTo: [],
      callsBackend: ["svc-web:GET:/api/posts/{slug}"],
      walk: ["slugPage", "load"],
    });
    expect(ver(ctx, "/").goesTo).toEqual(["/settings"]);
    expect(serves(ctx, "svc-web:GET:/api/posts/{slug}")).toBe("GET repo-sveltekit:src/routes/api/posts/[slug=slug]/+server.ts#L1");
  });
});

describe("file-based screens: Expo Router", () => {
  let ctx: Context;
  beforeAll(async () => (ctx = await mount("expo-router")));

  it("each file in app/ is a screen; _layout and +not-found are not; the .ios variant is the same route", () => {
    expect(paths(ctx)).toEqual([
      "/ repo-expo-router:app/(tabs)/index.tsx#L3",
      "/product/{id} repo-expo-router:app/product/[id].tsx#L8",
      "/profile repo-expo-router:app/(tabs)/profile.tsx#L1",
      "/settings repo-expo-router:app/settings.ios.tsx#L1",
      "/{rest} repo-expo-router:app/[...rest].tsx#L1",
    ]);
    expect(ver(ctx, "/settings").walk).toEqual(["SettingsIos", "Settings"]);
  });

  it("the _layout files wrap it, it navigates with router.push and reaches the `+api.ts` endpoint", () => {
    expect(ver(ctx, "/product/{id}")).toEqual({
      component: "Product @ repo-expo-router:app/product/[id].tsx#L8",
      wrappedIn: ["Root @ repo-expo-router:app/_layout.tsx#L3"],
      goesTo: ["/profile"],
      callsBackend: ["svc-web:GET:/api/products/{id}"],
      walk: ["Product", "load"],
    });
    expect(ver(ctx, "/").wrappedIn).toEqual(["Root @ repo-expo-router:app/_layout.tsx#L3", "Tabs @ repo-expo-router:app/(tabs)/_layout.tsx#L3"]);
    expect(serves(ctx, "svc-web:GET:/api/products/{id}")).toBe("GET repo-expo-router:app/api/products/[id]+api.ts#L1");
  });
});
