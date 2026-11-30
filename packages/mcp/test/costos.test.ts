import { describe, expect, it } from "vitest";
import { textosDe } from "../src/multi.js";

/** H9 (dec. 303): saber si un id aparece en la respuesta es buscar en un Set, con el mismo resultado que el `includes` de antes. */
describe("costo por consulta", () => {
  it("los textos de una respuesta: valores y claves, a cualquier profundidad", () => {
    const r = { pieza: "tabla-a", tecnicas: [{ id: "svc-x:GET:/a", tipo: "endpoint" }], anidado: { "svc-y:POST:/b": { n: 1, lista: [["pantalla-z"]] } }, nulo: null };
    const t = textosDe(r);
    for (const id of ["tabla-a", "svc-x:GET:/a", "svc-y:POST:/b", "pantalla-z", "endpoint"]) {
      expect(t.has(id), id).toBe(true);
      // Lo mismo que respondía el `includes` sobre el JSON.
      expect(JSON.stringify(r).includes(JSON.stringify(id)), id).toBe(true);
    }
    expect(t.has("svc-x")).toBe(false);
    expect(JSON.stringify(r).includes(JSON.stringify("svc-x"))).toBe(false);
  });

  it("una respuesta enorme se recorre sin recursión y una sola vez", () => {
    const ids = Array.from({ length: 200_000 }, (_, i) => `svc-x:GET:/r${i}`);
    let hondo: unknown = { fin: "abajo" };
    for (let i = 0; i < 50_000; i++) hondo = [hondo];
    const t0 = performance.now();
    const t = textosDe({ ids, hondo });
    const ms = performance.now() - t0;
    expect(t.has("svc-x:GET:/r199999")).toBe(true);
    expect(t.has("abajo")).toBe(true);
    expect(ms).toBeLessThan(5_000);
  });
});
