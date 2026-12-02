import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { loadContext, compileDir, screen, whoCalls, type Context } from "@flowbrain/core";
import { writeIndex, index, readRepo, tsParser, type Extraction } from "../src/index.js";

/**
 * What extractors solved in the real project (decision 159): routes hanging off a layout, functions published in a
 * context and the object a hook returns. One fixture per case in `fixtures/hooks-and-context/<case>`: a React web app
 * and an Express API.
 */
const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "../../..");
const FX = (c: string) => join(ROOT, "fixtures/hooks-and-context", c);
const page = (id: string, type: string, extra: string[] = []) => ["---", `id: ${id}`, `type: ${type}`, `name: ${id}`, `summary: ${id}.`, ...extra, "---", `# ${id}`].join("\n") + "\n";

const dirs: string[] = [];
afterAll(() => Promise.all(dirs.map((d) => rm(d, { recursive: true, force: true }))));

async function mount(c: string): Promise<Context> {
  const brain = await mkdtemp(join(tmpdir(), `brain-hooks-${c}-`));
  dirs.push(brain);
  const repo = `repo-${c}`;
  await mkdir(join(brain, "technology"), { recursive: true });
  await writeFile(join(brain, "technology", `${repo}.md`), page(repo, "repo"));
  await writeFile(join(brain, "technology", "svc-api.md"), page("svc-api", "svc", [`lives_in: [${repo}]`, "entry_points:", "  startup: apps/api/src/routes.ts"]));
  await writeFile(join(brain, "technology", "svc-web.md"), page("svc-web", "svc", [`lives_in: [${repo}]`, "entry_points:", "  startup: apps/web/src/App.tsx"]));
  await writeIndex(brain, await index(FX(c), brain));
  await compileDir(brain);
  return loadContext(brain);
}
const extract = (c: string) => tsParser.extract(readRepo(FX(c))) as Extraction;
const file = (x: Extraction, path: string) => x.files.find((a) => a.path === `apps/web/src/${path}`)!;
const invokes = (x: Extraction, path: string) => (file(x, path).invokes ?? []).map((i) => `${i.from} → ${i.symbol} L${i.line}`).sort();
const calls = (ctx: Context, path: string) => screen(ctx, { path, budget_tokens: null }).callsBackend;

describe("layout: the screen inherits what the thing wrapping it does (fixtures/hooks-and-context/layout)", () => {
  let ctx: Context;
  beforeAll(async () => (ctx = await mount("layout")));

  it("a component's relative routes hang off the route that mounts it, with the component as a wrapper", () => {
    const ps = extract("layout").screens.map((p) => `${p.path} ${p.component?.symbol} [${p.wrappedIn.map((e) => e.symbol).join(", ")}]${p.pending ? " pending" : ""}`);
    expect(ps.sort()).toEqual([
      "/ Home [Frame]",
      // React Router 6: <Routes> descendants inside `Admin`, mounted at /admin/*.
      "/admin/* Admin [Frame]",
      "/admin/users Users [Frame, Admin]",
      "/admin/users/{uid} User [Frame, Admin]",
      // A component no route mounts: its relative routes start from the root, as in the app's <Routes>.
      "/lost Orphan []",
      "/tournaments/{id} Tournament []",
      // React Router 5: `${path}/listas` with useRouteMatch's path.
      "/tournaments/{id}/lists Lists [Tournament]",
      // `${url}/x` in a component nobody mounts: the prefix is unknown.
      "/{url}/x Orphan [] pending",
    ]);
  });

  it("the calls of the layout (<Outlet />) and of the component that mounts the routes belong to the screen", () => {
    expect(calls(ctx, "/admin/users")).toEqual(["svc-api:GET:/api/session", "svc-api:GET:/api/permissions", "svc-api:GET:/api/users"]);
    expect(calls(ctx, "/")).toEqual(["svc-api:GET:/api/session"]);
    expect(calls(ctx, "/tournaments/{id}/lists")).toEqual(["svc-api:GET:/api/lists"]);
    expect(screen(ctx, { path: "/admin/users", budget_tokens: null }).notices).toContain("the flow includes what its layouts and guards do (Frame, Admin): their calls belong to the screen");
  });

  it("the layout's navigation does not pass to the screen, and the unresolved route says so", () => {
    const r = screen(ctx, { path: "/{url}/x", budget_tokens: null });
    expect(r.notices.some((a) => a.startsWith("unresolved route: route built with the `path` of the route that mounts Lost"))).toBe(true);
  });
});

describe("context: what a Provider publishes reaches whoever consumes it (fixtures/hooks-and-context/context)", () => {
  let ctx: Context;
  beforeAll(async () => (ctx = await mount("context")));

  it("the functions in the Provider's value are symbols of their own, with their range", () => {
    const x = extract("context");
    const s = (r: string) => file(x, r).symbols.filter((y) => y.name.includes(".")).map((y) => `${y.name} ${y.line}-${y.end}`);
    // `value={{ usuario, permisos, entrar, close: salir }}`: `usuario` and `permisos` are data. `guardarToken` is not
    // published, but it belongs to the Provider and `entrar` calls it: it is also a symbol, so the chain continues.
    expect(s("context/SessionProvider.jsx")).toEqual(["SessionProvider.saveToken 9-11", "SessionProvider.enter 12-17", "SessionProvider.exit 18-21"]);
    expect(invokes(x, "context/SessionProvider.jsx")).toContain("SessionProvider.enter → SessionProvider.saveToken L15");
    // `value={valor}` with `useMemo(() => ({ agregar, vaciar: () => … }))`.
    expect(s("context/Cart.tsx")).toEqual(["CartProvider.add 11-13", "CartProvider.clear 17-19"]);
  });

  it("direct useContext, a context hook, destructured or with a dot: goes to the Provider's function", () => {
    const x = extract("context");
    expect(invokes(x, "pages/Login.jsx")).toEqual(["Login → SessionProvider.enter L6", "Login → useSession L4"]);
    // `onClick={sesion.close}`: the key `close` is `salir`. Reading the context means depending on the data the
    // Provider loads: `permisos` comes from `usePermisos()`.
    expect(invokes(x, "pages/Profile.jsx")).toEqual(["Profile → SessionProvider.exit L6", "Profile → usePermissions L5"]);
    expect(invokes(x, "context/SessionProvider.jsx")).toContain("useSession → usePermissions L27");
    expect(invokes(x, "pages/Shop.tsx")).toEqual(["Shop → CartProvider.add L9", "Shop → CartProvider.clear L10", "Shop → useCart L6"]);
  });

  it("what the context does not expose stays unresolved, with the reason", () => {
    expect(file(extract("context"), "pages/Login.jsx").unresolved).toEqual([{ from: "Login", line: 7, call: "reload", reason: "useSession (SessionContext) does not expose `reload`" }]);
  });

  it("screens reach what the Provider calls, even if the Provider is above the router", () => {
    expect([...calls(ctx, "/login")].sort()).toEqual(["svc-api:GET:/api/permissions", "svc-api:POST:/api/login", "svc-api:PUT:/api/token"]);
    expect([...calls(ctx, "/profile")].sort()).toEqual(["svc-api:GET:/api/permissions", "svc-api:POST:/api/logout"]);
    expect([...calls(ctx, "/shop")].sort()).toEqual(["svc-api:DELETE:/api/cart", "svc-api:POST:/api/cart/{id}"]);
    expect(whoCalls(ctx, { symbol: "SessionProvider.enter", budget_tokens: null }).calls.filter((l) => l.depth === 1).map((l) => l.who.split(" @ ")[0]).sort()).toEqual(["Login", "SessionProvider"]);
  });
});

describe("hook object: the call goes to the function inside the hook (fixtures/hooks-and-context/object-hook)", () => {
  let ctx: Context;
  beforeAll(async () => (ctx = await mount("object-hook")));

  it("the functions of the returned object are symbols, with what they call", () => {
    const x = extract("object-hook");
    expect(file(x, "hooks/useOrders.ts").symbols.filter((y) => y.name.includes(".")).map((y) => y.name)).toEqual(["useOrders.load", "useOrders.save", "useOrders.delete"]);
    expect(invokes(x, "hooks/useOrders.ts")).toContain("useOrders.save → api.create L12");
    // In JavaScript too: `useOtp` is an arrow that returns `{ abrir, close }`.
    expect(file(x, "hooks/useOtp.js").symbols.map((y) => y.name)).toEqual(["useOtp", "useOtp.open", "useOtp.close"]);
  });

  it("destructured (with alias) or with a dot, in TypeScript and in JavaScript", () => {
    const x = extract("object-hook");
    // `enviar({ grabar })`: passed in a shorthand object it also counts as a use.
    expect(invokes(x, "pages/Orders.tsx")).toEqual(["Orders → send L13", "Orders → useOrders L9", "Orders → useOrders.load L11", "Orders → useOrders.save L13"]);
    // Before, `otp.abrir` went to a loose `abrir` that does not exist, and `pedidos.borrar` went nowhere.
    expect(invokes(x, "pages/Order.tsx")).toEqual(["Order → useOrders L5", "Order → useOrders.delete L9", "Order → useOtp L6", "Order → useOtp.open L10"]);
    expect(file(x, "pages/Order.tsx").unresolved).toEqual([{ from: "Order", line: 11, call: "otp.resend", reason: "useOtp does not expose `resend`" }]);
  });

  it("who_calls goes from the hook's function to the screen, and the screen to the endpoints", () => {
    expect(whoCalls(ctx, { symbol: "useOrders.delete", budget_tokens: null }).calls.filter((l) => l.depth === 1).map((l) => l.who.split(" @ ")[0]).sort()).toEqual(["Order", "useOrders"]);
    expect([...calls(ctx, "/orders/{id}")].sort()).toEqual(["svc-api:DELETE:/api/orders/{id}", "svc-api:GET:/api/orders", "svc-api:POST:/api/orders", "svc-api:POST:/api/otp"]);
  });
});
