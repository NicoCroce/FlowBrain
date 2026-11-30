import { describe, expect, it } from "vitest";
import { IDIOMA_JS } from "../src/index.js";
import { GRAFO3D_JS } from "../src/viewer-3d.js";

/**
 * Fase 5 (auditoría de la interfaz, docs/auditoria/F-interfaz.md): lo que se arregló y se puede probar sin navegador.
 */
function teclado() {
  let oyente: ((ev: unknown) => void) | null = null;
  const document = { addEventListener: (t: string, fn: (ev: unknown) => void) => void (t === "keydown" ? (oyente = fn) : null), querySelectorAll: () => [], getElementById: () => null, documentElement: { lang: "" } };
  new Function("window", "document", "localStorage", IDIOMA_JS)({}, document, { getItem: () => null, setItem: () => {} });
  const tecla = (key: string, target: Record<string, unknown>, defaultPrevented = false) => {
    let prevenido = false;
    oyente!({ key, target, defaultPrevented, preventDefault: () => void (prevenido = true) });
    return prevenido;
  };
  return { tecla };
}
const elemento = (tag: string, role: string | null, extra: Record<string, unknown> = {}) => {
  const e = { tagName: tag, clics: 0, getAttribute: (k: string) => (k === "role" ? role : null), click: () => void e.clics++, ...extra };
  return e;
};

describe("interfaz: teclado", () => {
  it("lo que se presenta como botón (role=button) se activa con Enter o Espacio, una sola vez", () => {
    const { tecla } = teclado();
    const cifra = elemento("DIV", "button");
    expect(tecla("Enter", cifra)).toBe(true);
    expect(tecla(" ", cifra)).toBe(true);
    expect(cifra.clics).toBe(2);
    // Si la pantalla ya lo atendió (Especificaciones tiene su propio manejo), no se repite.
    tecla("Enter", cifra, true);
    expect(cifra.clics).toBe(2);
    // Otras teclas, botones nativos y piezas del diagrama (SVG, que tiene su manejo) no se tocan.
    tecla("a", cifra);
    const nativo = elemento("BUTTON", "button");
    tecla("Enter", nativo);
    const caja = elemento("g", "button", { ownerSVGElement: {} });
    tecla("Enter", caja);
    expect([cifra.clics, nativo.clics, caja.clics]).toEqual([2, 0, 0]);
  });
});

describe("interfaz: mapa 3D", () => {
  it("el buscador no recorta en silencio y dice cuando no hay nada", () => {
    expect(GRAFO3D_JS).toContain("data-todos-res");
    expect(GRAFO3D_JS).toContain(" coincidencias");
    expect(GRAFO3D_JS).toContain("Nada del mapa se llama");
    expect(GRAFO3D_JS).not.toMatch(/\.slice\(0, 6\);\s*r\.innerHTML/);
  });
  it("la ficha cuenta conexiones con la misma cifra en la línea y en el plegado", () => {
    expect(GRAFO3D_JS).toContain('"Conexiones por cerebro · " + num(n.deg)');
    expect(GRAFO3D_JS).not.toContain('"Conexiones por cerebro · " + n.adj.length');
  });
  it("los huecos de la cadena incluyen las llamadas que el parser no resolvió, y se pueden ver todos", () => {
    expect(GRAFO3D_JS).toContain("D.codigo.sinResolver");
    expect(GRAFO3D_JS).toContain('data-tz-todas="h"');
    expect(GRAFO3D_JS).toContain("Ninguno registrado");
  });
});
