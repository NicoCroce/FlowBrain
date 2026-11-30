import { describe, expect, it } from "vitest";
// @ts-expect-error: script de Node sin tipos
import { CANAL_NUEVO, changelogHasta, compararVersiones, leerArgumentos, notasDe, problemaDeOrden, problemaDePromocion, ramaDeRelease, siguienteVersion, veredictoCi, versionesDelChangelog } from "../../../scripts/release.mjs";

const md = [
  "# Cambios",
  "",
  "## 0.3.0 · 2026-11-27",
  "",
  "- Tres.",
  "",
  "## 0.2.0 · 2026-11-27",
  "",
  "- Dos.",
  "",
  "## 0.1.10 · 2026-11-25",
  "",
  "- Diez.",
  "",
  "## 0.1.1 · 2026-11-25",
  "",
  "- README.",
  "",
].join("\n");

describe("pnpm release", () => {
  it("calcula la versión siguiente", () => {
    expect(siguienteVersion("0.1.1", undefined)).toBe("0.1.1");
    expect(siguienteVersion("0.1.1", "patch")).toBe("0.1.2");
    expect(siguienteVersion("0.1.1", "minor")).toBe("0.2.0");
    expect(siguienteVersion("0.1.1", "major")).toBe("1.0.0");
    expect(siguienteVersion("0.1.1", "0.3.0")).toBe("0.3.0");
    expect(() => siguienteVersion("0.1.1", "otra")).toThrow(/patch, minor, major/);
  });
  it("toma las notas de la versión del CHANGELOG", () => {
    const corto = "# Cambios\n\n## 0.1.1 · 2026-11-25\n\n- README.\n\n## 0.1.0 · 2026-11-24\n\n- Primera.\n";
    expect(notasDe(corto, "0.1.1")).toBe("- README.");
    expect(notasDe(corto, "0.1.0")).toBe("- Primera.");
    expect(notasDe(corto, "0.1.10")).toBeNull();
    expect(notasDe(corto, "0.2.0")).toBeNull();
    expect(notasDe(md, "0.2.0")).toBe("- Dos.");
  });
  it("compara versiones por número, no como texto", () => {
    expect(compararVersiones("0.1.10", "0.1.9")).toBeGreaterThan(0);
    expect(compararVersiones("0.2.0", "0.10.0")).toBeLessThan(0);
    expect(compararVersiones("1.0.0", "1.0.0")).toBe(0);
  });
  it("lista las versiones del CHANGELOG", () => {
    expect(versionesDelChangelog(md)).toEqual(["0.3.0", "0.2.0", "0.1.10", "0.1.1"]);
  });
  it("corta el CHANGELOG en una versión: saca las posteriores y deja el resto igual", () => {
    expect(changelogHasta(md, "0.3.0")).toBe(md);
    const hasta02 = changelogHasta(md, "0.2.0");
    expect(hasta02.startsWith("# Cambios\n\n## 0.2.0 · 2026-11-27\n\n- Dos.\n\n## 0.1.10")).toBe(true);
    expect(hasta02).not.toContain("Tres");
    expect(hasta02.endsWith("- README.\n")).toBe(true);
    expect(changelogHasta(md, "0.1.9")).toBe("# Cambios\n\n## 0.1.1 · 2026-11-25\n\n- README.\n");
  });
  it("publica en orden: nada menor que la última de npm ni saltear una del CHANGELOG", () => {
    const npm = ["0.0.0-stage", "0.1.0", "0.1.1"];
    const cl = ["0.5.0", "0.4.0", "0.3.0", "0.2.0", "0.1.1", "0.1.0"];
    expect(problemaDeOrden("0.2.0", npm, cl)).toBeNull();
    expect(problemaDeOrden("0.4.0", npm, cl)).toMatch(/antes hay que publicar 0\.2\.0, 0\.3\.0/);
    expect(problemaDeOrden("0.3.0", [...npm, "0.2.0"], cl)).toBeNull();
    expect(problemaDeOrden("0.1.5", [...npm, "0.2.0"], cl)).toMatch(/menor que la última publicada en npm \(0\.2\.0\)/);
    // Ya publicada: se puede volver a correr para terminar el tag.
    expect(problemaDeOrden("0.2.0", [...npm, "0.2.0", "0.3.0"], cl)).toBeNull();
    // Una pre-release no cuenta como la última.
    expect(problemaDeOrden("0.1.2", ["0.1.1", "0.2.0-beta.1"], [])).toBeNull();
    expect(problemaDeOrden("0.1.0", [], [])).toBeNull();
  });
  it("lee los argumentos del modo --desde", () => {
    expect(leerArgumentos(["minor", "--dry-run"])).toEqual({ pedido: "minor", desde: null, seco: true, preparar: false, promover: false, sinCi: false });
    expect(leerArgumentos(["0.3.0", "--desde", "a4486a8"])).toEqual({ pedido: "0.3.0", desde: "a4486a8", seco: false, preparar: false, promover: false, sinCi: false });
    expect(leerArgumentos(["--desde=a4486a8", "0.3.0", "--preparar"])).toEqual({ pedido: "0.3.0", desde: "a4486a8", seco: false, preparar: true, promover: false, sinCi: false });
    expect(leerArgumentos(["0.3.0", "--desde", "a4486a8", "--dry-run"])).toEqual({ pedido: "0.3.0", desde: "a4486a8", seco: true, preparar: false, promover: false, sinCi: false });
    expect(() => leerArgumentos(["0.3.0", "--desde"])).toThrow(/necesita un commit/);
    expect(() => leerArgumentos(["minor", "--desde", "a4486a8"])).toThrow(/versión va explícita/);
    expect(() => leerArgumentos(["0.3.0", "--preparar"])).toThrow(/--preparar es para --desde/);
    // --sin-ci (dec. 316): solo para un corte, nunca para publicar desde main.
    expect(leerArgumentos(["0.3.0", "--desde", "a4486a8", "--sin-ci"])).toEqual({ pedido: "0.3.0", desde: "a4486a8", seco: false, preparar: false, promover: false, sinCi: true });
    expect(() => leerArgumentos(["0.3.0", "--sin-ci"])).toThrow(/--sin-ci es para --desde/);
    expect(ramaDeRelease("0.3.0")).toBe("release/v0.3.0");
  });

  it("--promover va solo y con la versión explícita (dec. 299)", () => {
    expect(leerArgumentos(["0.3.0", "--promover", "--dry-run"])).toEqual({ pedido: "0.3.0", desde: null, seco: true, preparar: false, promover: true, sinCi: false });
    expect(() => leerArgumentos(["minor", "--promover"])).toThrow(/versión va explícita/);
    expect(() => leerArgumentos(["0.3.0", "--promover", "--desde", "a4486a8"])).toThrow(/--promover va solo/);
  });

  it("una versión nueva va al canal next; promover a latest exige que esté publicada y no baje a nadie", () => {
    expect(CANAL_NUEVO).toBe("next");
    expect(problemaDePromocion("0.3.0", ["0.2.0"], { latest: "0.2.0" })?.motivo).toMatch(/no está publicada/);
    expect(problemaDePromocion("0.3.0", ["0.2.0", "0.3.0"], { latest: "0.2.0", next: "0.3.0" })).toBeNull();
    expect(problemaDePromocion("0.3.0", ["0.3.0"], { latest: "0.3.0" })).toEqual({ motivo: "0.3.0 ya es latest", ya: true });
    expect(problemaDePromocion("0.2.0", ["0.2.0", "0.3.0"], { latest: "0.3.0" })?.motivo).toMatch(/menor que la latest/);
  });

  it("publicar exige la CI verde del commit: la última corrida de ese commit manda", () => {
    const sha = "abc1234def";
    expect(veredictoCi([], sha).estado).toBe("sin_corrida");
    expect(veredictoCi([{ headSha: "otro", status: "completed", conclusion: "success", databaseId: 1 }], sha).estado).toBe("sin_corrida");
    expect(veredictoCi([{ headSha: sha, status: "in_progress", conclusion: "", databaseId: 2 }], sha).estado).toBe("corriendo");
    expect(veredictoCi([{ headSha: sha, status: "completed", conclusion: "failure", databaseId: 3 }], sha)).toMatchObject({ estado: "roja", detalle: expect.stringContaining("failure") });
    // Un reintento verde después de una roja: vale el último.
    expect(veredictoCi([{ headSha: sha, status: "completed", conclusion: "failure", databaseId: 3 }, { headSha: sha, status: "completed", conclusion: "success", databaseId: 4 }], sha).estado).toBe("verde");
  });
});
