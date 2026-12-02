import { describe, expect, it } from "vitest";
import { applyDeclaredCalls, declaredHttpOf, readDeclaredCalls } from "../src/index.js";

const files = () => [
  {
    path: "src/OrderController.php",
    symbols: [{ name: "PedidoController", line: 5 }, { name: "PedidoController.crear", line: 10, end: 20 }],
    unresolved: [{ from: "PedidoController.crear", line: 14, call: "$svc->emitir" }],
  } as { path: string; symbols: Array<{ name: string; line: number; end?: number }>; invokes?: Array<{ from: string; file: string; symbol: string; line: number }>; unresolved?: Array<{ from: string; line: number; call: string }> },
  { path: "src/Facturador.php", symbols: [{ name: "Facturador.emitir", line: 8, end: 12 }] },
];
const yaml = (extra: string[]) => ["calls:", ...extra].join("\n");
const well = ['  - from: "repo-x:src/OrderController.php#PedidoController.crear"', "    line: 14", '    toward: "repo-x:src/Facturador.php#Facturador.emitir"', "    origin: model"];

describe("declared calls (calls.yaml)", () => {
  it("the one that can be verified enters the index and stops being unresolved", () => {
    const a = files();
    const { calls: calls, rejected: rejected } = readDeclaredCalls(yaml(well));
    expect(rejected).toEqual([]);
    expect(applyDeclaredCalls(a, "repo-x", calls)).toEqual({ applied: 1, rejected: [] });
    expect(a[0]!.invokes).toEqual([{ from: "PedidoController.crear", file: "src/Facturador.php", symbol: "Facturador.emitir", line: 14 }]);
    expect(a[0]!.unresolved).toBeUndefined();
    // Applying it again does not duplicate it, and does not touch another repo.
    applyDeclaredCalls(a, "repo-x", calls);
    expect(a[0]!.invokes).toHaveLength(1);
    expect(applyDeclaredCalls(files(), "repo-otro", calls)).toEqual({ applied: 0, rejected: [] });
  });

  it("the one that cannot be verified is rejected with the reason, without touching the index", () => {
    const useCase = (change: (l: string[]) => string[]) => {
      const a = files();
      const r = applyDeclaredCalls(a, "repo-x", readDeclaredCalls(yaml(change([...well]))).calls);
      expect(a[0]!.invokes).toBeUndefined();
      return r.rejected[0];
    };
    expect(useCase((l) => ((l[2] = '    toward: "repo-x:src/Facturador.php#Facturador.noExiste"'), l))).toContain("repo-x:src/Facturador.php#Facturador.noExiste is not in the index");
    expect(useCase((l) => ((l[1] = "    line: 99"), l))).toContain("line 99 is not inside PedidoController.crear (10-20)");
    expect(useCase((l) => ((l[2] = '    toward: "repo-y:src/Facturador.php#Facturador.emitir"'), l))).toContain("the target is in another repo");
    expect(readDeclaredCalls(yaml(['  - from: "sin-forma"', "    line: 1"])).rejected).toHaveLength(1);
    expect(readDeclaredCalls("calls: [").rejected[0]).toContain("invalid YAML");
  });

  it("declared HTTP calls: those that fall inside a symbol that exists are valid", () => {
    const y = ["http:", '  - from: "repo-x:src/OrderController.php#PedidoController.crear"', "    line: 15", "    method: get", '    path: "/facturas/{id}"', "    base: API_URL", '  - from: "repo-x:src/OrderController.php#PedidoController.crear"', "    line: 99", "    method: GET", '    path: "/x"', '  - from: "repo-x:src/OrderController.php#PedidoController.crear"', "    line: 15", "    method: GET", "    path: sin-barra"].join("\n");
    const d = readDeclaredCalls(y);
    expect(d.http.map((h) => `${h.method} ${h.path} ${h.base ?? ""}`)).toEqual(["GET /facturas/{id} API_URL", "GET /x "]);
    expect(d.rejected).toHaveLength(1);
    const r = declaredHttpOf(files(), "repo-x", d.http);
    expect(r.valid.map((h) => `${h.file}#L${h.line} ${h.path}`)).toEqual(["src/OrderController.php#L15 /facturas/{id}"]);
    expect(r.rejected[0]).toContain("line 99 is not inside PedidoController.crear");
  });
});
