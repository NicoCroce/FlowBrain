import { mkdtemp, mkdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { compile, FORMATO_FICHAS, hidratarFichas, leerEntradas, leerFichas, serializarFichas, stringifyCanonical, type Ficha, type Paso, type Recorrido } from "../src/index.js";

/**
 * H10 de la auditoría D: `features.json` guarda los recorridos como DAG compartido (formato 2). Un subárbol que
 * comparten muchos endpoints va una vez en la tabla `pasos` y cada recorrido lo referencia con un rango.
 */

/**
 * Recorrido como lo arma el motor sobre un subgrafo en capas (`alto` capas de `ancho` métodos, cada uno llama a todos
 * los de la capa siguiente): DFS con memo por recorrido, lo ya visitado va con `repite: "antes"`. `compartir` reusa los
 * objetos de paso entre recorridos (como quedan después de hidratar); si no, cada recorrido tiene los suyos (como el motor).
 */
function generador(ancho: number, alto: number, compartir: boolean) {
  const cache = new Map<string, Paso>();
  const paso = (simbolo: string, nivel: number, desde: string | null, profundidad: number, repite?: "antes"): Paso => {
    const p: Paso = {
      simbolo,
      evidencia: `repo-x:src/${simbolo.split(".")[0]}.ts#L${10 + nivel}`,
      capa: "logica",
      nivel,
      profundidad,
      desde,
      toca: nivel === alto ? [{ verbo: "lee_de", hasta: "tabla-pedidos", endpoint: null }] : [],
      ...(repite ? { repite } : {}),
    } as Paso;
    if (!compartir) return p;
    const k = JSON.stringify(p);
    const previo = cache.get(k);
    if (previo) return previo;
    cache.set(k, p);
    return p;
  };
  return (ep: string): Recorrido => {
    const pasos: Paso[] = [];
    const vistos = new Set<string>();
    const handler = `Ctrl${ep}.atender`;
    pasos.push(paso(handler, 0, null, 1));
    // Pila explícita: (capa, índice, nivel, desde).
    const pila: Array<[number, number, number, string]> = [];
    for (let i = ancho - 1; i >= 0; i--) pila.push([0, i, 1, handler]);
    while (pila.length) {
      const [c, i, nivel, desde] = pila.pop()!;
      const s = `Svc${c}_${i}.hacer`;
      if (vistos.has(s)) {
        pasos.push(paso(s, nivel, desde, c + 2, "antes"));
        continue;
      }
      vistos.add(s);
      pasos.push(paso(s, nivel, desde, c + 2));
      if (c + 1 < alto) for (let j = ancho - 1; j >= 0; j--) pila.push([c + 1, j, nivel + 1, s]);
    }
    return { endpoint: ep, pasos };
  };
}

function fichas(endpoints: number, ancho: number, alto: number, compartir = false): Ficha[] {
  const rec = generador(ancho, alto, compartir);
  const eps = Array.from({ length: endpoints }, (_, i) => `svc-x:GET:/r${i}`);
  return [
    {
      id: "feat-x",
      codigo: ["repo-x:src"],
      cuerpo: "# X\n",
      archivos: 1,
      implementan: ["svc-x"],
      expone: eps,
      usa: [],
      datos: [],
      usaFuncionalidades: [],
      usadaPor: [],
      recorridos: eps.map((ep) => rec(ep)),
      dominio: [],
      pantallas: [],
      tests: [],
      especificaciones: [],
    },
  ];
}

const formaVieja = (fs: Ficha[]) => stringifyCanonical({ funcionalidades: fs, version: 1 });

describe("features.json como DAG compartido (H10)", () => {
  it("muchos endpoints sobre un subgrafo compartido: el archivo crece lineal y baja más de un orden de magnitud", () => {
    const f100 = fichas(100, 10, 10);
    const viejo = Buffer.byteLength(formaVieja(f100));
    const nuevo100 = Buffer.byteLength(serializarFichas(f100));
    const nuevo200 = Buffer.byteLength(serializarFichas(fichas(200, 10, 10)));
    // 100 endpoints × 911 pasos: unos 34 MB en la forma vieja, unas decenas de KB en la nueva.
    expect(f100[0]!.recorridos[0]!.pasos.length).toBe(911);
    expect(nuevo100 * 10).toBeLessThan(viejo);
    // Cada endpoint más suma lo que es solo suyo (su handler y los pasos que cuelgan de él, que tienen otro `desde`) y
    // rangos hacia el subárbol compartido, no el subárbol (~340 KB por endpoint en la forma vieja): límite holgado de 5 KB.
    expect((nuevo200 - nuevo100) / 100).toBeLessThan(5 * 1024);
  });

  it("1000 endpoints × subgrafo de 20×10 (antes «Invalid string length») se serializa y vuelve", () => {
    const fs = fichas(1000, 20, 10, true);
    expect(fs[0]!.recorridos[0]!.pasos.length).toBe(3621);
    const texto = serializarFichas(fs);
    // La forma vieja serían 3,6 millones de pasos (más de 1 GB de texto); la nueva, la tabla más un rango por endpoint.
    expect(Buffer.byteLength(texto)).toBeLessThan(10 * 1024 * 1024);
    const vuelta = hidratarFichas(JSON.parse(texto));
    expect(vuelta[0]!.recorridos).toHaveLength(1000);
    expect(vuelta[0]!.recorridos[999]!.pasos).toEqual(fs[0]!.recorridos[999]!.pasos);
    // Los pasos compartidos son el mismo objeto: la memoria tampoco se multiplica.
    expect(vuelta[0]!.recorridos[0]!.pasos[5]).toBe(vuelta[0]!.recorridos[999]!.pasos[5]);
    // Armar 3,6 millones de pasos lleva unos segundos; con la suite entera en paralelo, más.
  }, 60_000);

  it("ida y vuelta: hidratar lo escrito da exactamente las mismas fichas (también con el compile del fixture)", async () => {
    const fs = fichas(30, 4, 3);
    expect(hidratarFichas(JSON.parse(serializarFichas(fs)))).toEqual(JSON.parse(formaVieja(fs)).funcionalidades);

    const base = await leerEntradas(resolve(dirname(fileURLToPath(import.meta.url)), "../../../fixtures/checkout"));
    const paginas = base.paginas.map((p) =>
      p.ruta === "product/feat-checkout.md" ? { ...p, contenido: p.contenido.replace("verificado: 2026-11-15\n", "verificado: 2026-11-15\ncodigo:\n  - repo-tienda:apps\n") } : p,
    );
    const { funcionalidades, generados } = compile({ ...base, paginas });
    const texto = generados["_build/features.json"]!;
    expect(JSON.parse(texto).version).toBe(FORMATO_FICHAS);
    expect(hidratarFichas(JSON.parse(texto))).toEqual(JSON.parse(formaVieja(funcionalidades)).funcionalidades);
  });

  it("un features.json del formato 1 (recorridos enteros) se sigue leyendo", async () => {
    const fs = fichas(3, 3, 2);
    const dir = await mkdtemp(join(tmpdir(), "fichas-"));
    try {
      await mkdir(join(dir, "_build"));
      await writeFile(join(dir, "_build/features.json"), formaVieja(fs));
      expect(await leerFichas(dir)).toEqual(JSON.parse(formaVieja(fs)).funcionalidades);
      await rm(join(dir, "_build/features.json"));
      expect(await leerFichas(dir)).toEqual([]);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it("un formato más nuevo o una referencia rota dan un error que dice qué hacer", () => {
    expect(() => hidratarFichas({ version: FORMATO_FICHAS + 1, funcionalidades: [], pasos: [] })).toThrow(/newer FlowBrain.*update FlowBrain.*flowbrain compile/);
    const roto = JSON.parse(serializarFichas(fichas(2, 2, 2)));
    roto.funcionalidades[0].recorridos[0].pasos = "0-999";
    expect(() => hidratarFichas(roto)).toThrow(/step table.*flowbrain compile/);
    expect(() => hidratarFichas({ version: 2 })).toThrow(/expected shape/);
  });
});
