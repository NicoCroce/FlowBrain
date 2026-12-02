import { describe, expect, it } from "vitest";
import { addCodeToPage, changeSpecStatus, FrontmatterSchema, parsePage } from "../src/index.js";

const LEGACY = `---
id: feat-pedidos
tipo: feat
nombre: Pedidos
resumen: Alta de pedidos
estado: vigente
origen: curado
codigo:
  - repo-a:src/pedidos
relaciones:
  - verbo: llama_a
    destino: svc-pagos
    evidencia: repo-a:src/p.ts#L3
    origen: inferido
    estado: dudoso
especificaciones:
  - id: crea-pedido
    texto: Crea el pedido
    tipo: negocio
    estado: propuesta
    archivos:
      - repo-a:src/pedidos/crear.ts
    hallazgo:
      resultado: no_testeable
      cambio: Habria que inyectar el reloj
      decision: regla_mal
casos:
  - id: caso-1
    nombre: Hacer un pedido
    quien: Cliente
    especificaciones:
      - crea-pedido
    problema: Falta el paso de pago
---
Cuerpo.
`;

describe("legacy Spanish frontmatter keys are still read", () => {
  it("parsePage returns the current key and value names, and the result validates", () => {
    const p = parsePage("product/feat-pedidos.md", LEGACY);
    const r = FrontmatterSchema.safeParse(p.data);
    expect(r.success).toBe(true);
    expect(p.data).toMatchObject({
      type: "feat",
      name: "Pedidos",
      summary: "Alta de pedidos",
      status: "active",
      origin: "curated",
      code: ["repo-a:src/pedidos"],
      relations: [{ verb: "calls", target: "svc-pagos", evidence: "repo-a:src/p.ts#L3", origin: "inferred", status: "dubious" }],
      specs: [{ id: "crea-pedido", text: "Crea el pedido", type: "business", status: "proposed", files: ["repo-a:src/pedidos/crear.ts"], finding: { result: "not_testable", change: "Habria que inyectar el reloj", decision: "rule_wrong" } }],
      cases: [{ id: "caso-1", name: "Hacer un pedido", who: "Cliente", specs: ["crea-pedido"], problem: "Falta el paso de pago" }],
    });
    expect(p.data).not.toHaveProperty("codigo");
  });

  it("the page type `tabla` reads as `table`", () => {
    const p = parsePage("technology/t.md", "---\nid: table-x\ntipo: tabla\nnombre: x\n---\n");
    expect(p.data).toMatchObject({ type: "table" });
  });

  it("editing a legacy page writes only the current names (no duplicated keys)", () => {
    const added = addCodeToPage("product/feat-pedidos.md", LEGACY, "repo-b:src/otro");
    expect(added.change).toBe(true);
    expect(added.content).toContain("code:");
    expect(added.content).toContain("repo-b:src/otro");
    expect(added.content).not.toMatch(/^codigo:/m);
    const confirmed = changeSpecStatus("product/feat-pedidos.md", LEGACY, "crea-pedido", "confirmed");
    expect(confirmed.content).toContain("status: confirmed");
    expect(confirmed.content).not.toMatch(/estado:|especificaciones:/);
  });

  it("a key whose new name is already present is not renamed over it", () => {
    const p = parsePage("product/f.md", "---\nid: feat-x\ntype: feat\ntipo: svc\nname: X\n---\n");
    expect(p.data).toMatchObject({ type: "feat", tipo: "svc" });
  });
});
