import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { addDeclaration, interpretRegistry, markNotProduct, readChecks, readDeclaredCalls, readNotProduct } from "../src/index.js";

describe("legacy Spanish YAML names are still read", () => {
  it("calls.yaml: llamadas/desde/linea/hacia/origen/nota and http metodo/ruta", () => {
    const r = readDeclaredCalls(`llamadas:
  - desde: "repo-x:a.php#A.b"
    linea: 4
    hacia: "repo-x:c.php#C.d"
    origen: modelo
    nota: "x"
http:
  - desde: "repo-x:a.php#A.b"
    linea: 5
    metodo: get
    ruta: "/p"
    origen: persona
`);
    expect(r.rejected).toEqual([]);
    expect(r.calls).toEqual([{ from: "repo-x:a.php#A.b", toward: "repo-x:c.php#C.d", line: 4, origin: "model", note: "x" }]);
    expect(r.http).toEqual([{ from: "repo-x:a.php#A.b", line: 5, method: "GET", path: "/p", origin: "person" }]);
  });

  it("calls.yaml: adding a declaration migrates the old keys and keeps comments", () => {
    const old = `# mine\nllamadas:\n  - desde: "repo-x:a.php#A.b"\n    linea: 4\n    hacia: "repo-x:c.php#C.d"\n`;
    const { content } = addDeclaration(old, "calls", { from: "repo-x:a.php#A.e", toward: "repo-x:c.php#C.d", line: 9 });
    expect(content).toContain("# mine");
    expect(content).not.toMatch(/llamadas|desde|linea|hacia/);
    expect(readDeclaredCalls(content).calls).toHaveLength(2);
  });

  it("not-product.yaml: no_producto/entrada/motivo/origen and the values generado, otro, sin-uso", () => {
    const r = readNotProduct(`no_producto:
  - entrada: "repo-x:scripts"
    motivo: generado
    origen: persona
  - entrada: "repo-x:misc"
    motivo: otro
  - entrada: "svc-x:POST:/hook"
    motivo: sin-uso
`);
    expect(r.rejected).toEqual([]);
    expect(r.marks).toEqual([
      { entry: "repo-x:scripts", reason: "generated", origin: "person" },
      { entry: "repo-x:misc", reason: "other" },
      { entry: "svc-x:POST:/hook", reason: "unused" },
    ]);
  });

  it("not-product.yaml: writing migrates the file to the new names", () => {
    const old = `no_producto:\n  - entrada: "repo-x:scripts"\n    motivo: generado\n`;
    const { content } = markNotProduct(old, "repo-x:docs", "other");
    expect(content).not.toMatch(/no_producto|entrada|motivo|generado/);
    expect(readNotProduct(content).marks.map((m) => [m.entry, m.reason])).toEqual([["repo-x:scripts", "generated"], ["repo-x:docs", "other"]]);
  });

  it("checks.yaml: controles with tipo pantalla/llamada/traza/alcanza and its fields", () => {
    const r = readChecks(`controles:
  - { tipo: endpoint, metodo: post, ruta: "/api/login" }
  - { tipo: pantalla, ruta: "/login" }
  - { tipo: llamada, archivo: "src/api.ts", metodo: POST, ruta: "/login" }
  - { tipo: traza, endpoint: "POST /api/login", tabla: "user", nota: "n" }
  - { tipo: alcanza, pantalla: "/login", metodo: POST, ruta: "/login" }
`);
    expect(r.malformed).toEqual([]);
    expect(r.controls.map((c) => c.type)).toEqual(["endpoint", "screen", "call", "trace", "reaches"]);
    expect(r.controls[2]).toMatchObject({ file: "src/api.ts", method: "POST", path: "/login" });
    expect(r.controls[3]).toMatchObject({ table: "user", note: "n" });
    expect(r.controls[4]).toMatchObject({ screen: "/login" });
  });

  it("flowbrain.yaml: cerebros, comunicacion, conexiones, internas, preguntas", () => {
    const reg = interpretRegistry(
      `version: 1
cerebros:
  - nombre: web
    descripcion: front
    carpeta: w
    curado: false
    repos: [{ ruta: ../web, id: repo-web }]
  - nombre: api
    repos: [{ ruta: ../api }]
comunicacion:
  - { entre: [web, api], activa: true }
conexiones:
  - desde: web/svc-web
    hacia: api/svc-api
    por: API_URL
    origen: modelo
    evidencia: ["repo-web:a.ts#L3"]
    nota: n
internas:
  - { de: web/svc-web, por: /i18n, origen: persona }
preguntas: ["?"]
detectado: { cerebros: [x], por: y }
`,
      "/tmp/reg",
    );
    expect(reg.brains.map((b) => [b.name, b.description, b.curated])).toEqual([["web", "front", false], ["api", null, true]]);
    // Paths are resolved natively (`D:\tmp\web` on Windows).
    expect(reg.brains[0]!.repos[0]).toEqual({ path: resolve("/tmp/web"), id: "repo-web" });
    expect(reg.brains[0]!.root).toBe(resolve("/tmp/reg/w"));
    expect(reg.connected("web", "api")).toBe(true);
    expect(reg.connections[0]).toMatchObject({ from: { brain: "web", svc: "svc-web" }, toward: { brain: "api", svc: "svc-api" }, by: "API_URL", origin: "model", evidence: ["repo-web:a.ts#L3"], note: "n" });
    expect(reg.internal).toEqual([{ of: { brain: "web", svc: "svc-web" }, by: "/i18n" }]);
  });

  it("the new names win when a file mixes both", () => {
    const r = readNotProduct(`not_product:\n  - entry: "repo-x:a"\n    reason: test\n    motivo: config\n`);
    expect(r.marks[0]!.reason).toBe("test");
  });
});
