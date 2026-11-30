import { readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

/**
 * Lista de bloqueo de topes (dec. 264). FlowBrain muestra todo lo que entiende: un tope numérico que corta un
 * recorrido, una lista o un alcance sin decirlo es un error, no una optimización. Este test busca en `core`, `mcp` y
 * `parsers` las formas típicas de un tope (`.slice(0, N)`, una constante `MAX_*`/`TOPE_*`/`LIMITE_*`/`PROFUNDIDAD`,
 * `vuelta < N`, `tope || N`…) y compara cuántas hay por archivo con la lista de abajo, donde cada una está justificada:
 * qué corta y cómo avisa (un total, `truncado`, «… N more», un aviso en `coverage`) o por qué no corta nada.
 *
 * Si este test falla porque agregaste un tope: sacalo, o hacé que deje una marca que llegue a la respuesta (y a la
 * fidelidad si corta relaciones), y sumalo acá con su motivo. Si falla porque sacaste uno: bajá el número.
 */
const PERMITIDOS: Record<string, { cuantos: number; motivo: string }> = {
  // ---- core
  "packages/core/src/compile.ts": { cuantos: 1, motivo: "la huella de las entradas de `graph.json` (16 caracteres del sha256, dec. 292)" },
  "packages/core/src/engine/cerebros.ts": { cuantos: 3, motivo: "pistas de otros cerebros (3 nodos, con `coincidencias` = total); ejemplos de una conexión (3, con `llamadas` = total); LIMITES_BACK es Infinity" },
  "packages/core/src/engine/cobertura.ts": { cuantos: 5, motivo: "texto de un control mal formado en un error (120 caracteres); ejemplos de coverage con su total al lado (despacho, efectos sin clasificar, tablas sin columnas, manejadores con totalManejadores)" },
  "packages/core/src/engine/codigo.ts": { cuantos: 10, motivo: "commit corto (12 caracteres); sugerencias en errores «no existe» (8/6/6); ejemplos de casos de test (con `casos`); casosSinEspecificacion 40 (con `total`); llamadas por endpoint 8 (con `mas`); grupos `limite` 20 (parámetro, con `gruposOmitidos`); endpoints sin método 5 (con `total`); declaraciones que faltan 10 (con `total` y `enElIndice`)" },
  "packages/core/src/engine/fidelidad.ts": { cuantos: 17, motivo: "líneas y ejemplos de cada falta (con «and N more» o «…» y el conteo); archivos listados por `limite` (parámetro, con los totales)" },
  "packages/core/src/engine/herramientas.ts": { cuantos: 3, motivo: "buscar_nodo `limite` 10 (parámetro, con `total` y `simbolosOmitidos`); recorrer_grafo `profundidad` 1 por defecto (parámetro, sin máximo) y su validación" },
  "packages/core/src/engine/prompt.ts": { cuantos: 2, motivo: "el hook traza 3 rutas y 5 nodos por mensaje; los que quedan los nombra en una línea («N more mentioned not traced here»)" },
  "packages/core/src/finas.ts": { cuantos: 1, motivo: "LIMITES_ENDPOINT es Infinity (dec. 264)" },
  "packages/core/src/funcionalidades.ts": { cuantos: 4, motivo: "LIMITES_FICHA, LIMITES_PANTALLA y LIMITES_AGENTE son Infinity; 6 candidatas nombradas en el aviso de despacho, con «…» y `candidatos` = total" },
  "packages/core/src/git.ts": { cuantos: 1, motivo: "un hash de commit (40 caracteres)" },
  "packages/core/src/registro.ts": { cuantos: 1, motivo: "MAX_CEREBROS: validación del registro, con error explícito" },
  "packages/core/src/trazabilidad.ts": { cuantos: 1, motivo: "sugerencias en el error «could not resolve the node» (6)" },
  "packages/core/src/verificar.ts": { cuantos: 1, motivo: "una fecha ISO (10 caracteres)" },
  // ---- parsers (todos recortan textos para un nombre, un motivo o una evidencia, no listas ni recorridos, salvo los marcados)
  "packages/parsers/src/casos-de-test.ts": { cuantos: 2, motivo: "nombre de un caso de test y de su grupo (200 caracteres)" },
  "packages/parsers/src/efectos.ts": { cuantos: 2, motivo: "el nombre del paquete de un módulo (`@scope/x`, `org.x.y`): partes de un nombre" },
  "packages/parsers/src/envuelve.ts": { cuantos: 2, motivo: "dónde mirar si un middleware genérico es de sesión (4.000 caracteres del archivo) y el nombre de una función anónima (200)" },
  "packages/parsers/src/esquema-orm.ts": { cuantos: 1, motivo: "texto de una evidencia (80 caracteres)" },
  "packages/parsers/src/esquema-parser.ts": { cuantos: 2, motivo: "profundidad de paréntesis al leer un CREATE TABLE (`nivel < 0` cierra) y texto de una evidencia" },
  "packages/parsers/src/extractores.ts": { cuantos: 5, motivo: "textos de error y de motivos de rechazo de un extractor (el conteo de rechazos va completo)" },
  "packages/parsers/src/indexar.ts": { cuantos: 2, motivo: "MAX_ENDPOINTS_INFRA: endpoints listados por ruta de infraestructura, con `endpointsTotal`; texto de un motivo (120 caracteres)" },
  "packages/parsers/src/infra-comun.ts": { cuantos: 1, motivo: "texto de un detalle de infraestructura (117 caracteres + «…»)" },
  "packages/parsers/src/php-parser.ts": { cuantos: 2, motivo: "texto del receptor de una llamada sin resolver (60 caracteres); 6 candidatos nombrados en esa llamada sin resolver (el hueco queda igual)" },
  "packages/parsers/src/repo.ts": { cuantos: 3, motivo: "MAX_BYTES_CODIGO/MAX_BYTES_DATOS: archivos que no se parsean; la lista completa va a `_build/listing` y a `coverage.archivosNoLeidos`; 5 ejemplos por aviso con «… (N more)» (dec. 268)" },
  "packages/parsers/src/tipos.ts": { cuantos: 1, motivo: "el nombre del paquete de un módulo `@scope/x`" },
  "packages/parsers/src/ts-parser.ts": { cuantos: 7, motivo: "textos de llamadas, receptores y evidencias (60 a 80 caracteres)" },
};

const RAIZ = resolve(dirname(fileURLToPath(import.meta.url)), "../../..");
const CARPETAS = ["packages/core/src", "packages/mcp/src", "packages/parsers/src"];
const PATRONES = [
  /\.slice\(0,\s*\d+\)/g,
  /\b(?:const|let|var)\s+[A-Z_]*(?:TOPE|MAX|LIMITE?|PROFUNDIDAD|SALTOS|VUELTAS|INTENTOS)[A-Z_]*\s*(?::[^=\n]+)?=\s*[\d{]/g,
  /\b(?:vuelta|intento|salto|nivel|profundidad|niveles\.length|vistos\.size|visitados\.size)\s*<=?\s*\d+/g,
  /\b(?:tope|limite|profundidad)\s*(?:\|\||\?\?)\s*\d+/gi,
];

function archivos(dir: string): string[] {
  return readdirSync(dir)
    .sort()
    .flatMap((n) => {
      const p = join(dir, n);
      return statSync(p).isDirectory() ? archivos(p) : p.endsWith(".ts") ? [p] : [];
    });
}

/** Cada aparición, con su línea, por archivo (relativo a la raíz del repo). */
export function topesEnElCodigo(): Map<string, string[]> {
  const out = new Map<string, string[]>();
  for (const c of CARPETAS) {
    for (const a of archivos(join(RAIZ, c))) {
      const lineas = readFileSync(a, "utf8").split("\n");
      lineas.forEach((l, i) => {
        // Los comentarios no cortan nada.
        if (/^\s*(\/\/|\*|\/\*)/.test(l)) return;
        for (const p of PATRONES) for (const m of l.matchAll(p)) {
          const k = relative(RAIZ, a);
          (out.get(k) ?? out.set(k, []).get(k)!).push(`L${i + 1}: ${m[0]}`);
        }
      });
    }
  }
  return out;
}

describe("lista de bloqueo de topes (dec. 264)", () => {
  it("ningún tope numérico nuevo sin estar en la lista, con su motivo y su aviso", () => {
    const hay = topesEnElCodigo();
    const problemas: string[] = [];
    for (const [archivo, xs] of hay) {
      const permitido = PERMITIDOS[archivo]?.cuantos ?? 0;
      if (xs.length > permitido) problemas.push(`${archivo}: ${xs.length} (permitidos ${permitido})\n    ${xs.join("\n    ")}`);
      if (xs.length < permitido) problemas.push(`${archivo}: ${xs.length}, la lista dice ${permitido}: bajá el número`);
    }
    for (const archivo of Object.keys(PERMITIDOS)) if (!hay.has(archivo)) problemas.push(`${archivo}: ya no tiene topes, sacalo de la lista`);
    expect(problemas, problemas.join("\n")).toEqual([]);
  });

  it("los siete topes silenciosos de la auditoría no vuelven", () => {
    const leer = (a: string) => readFileSync(join(RAIZ, a), "utf8");
    expect(leer("packages/core/src/finas.ts")).not.toMatch(/pasos:\s*200|nivel:\s*12\b/);
    expect(leer("packages/core/src/impacto.ts")).not.toMatch(/tope \|\| 8/);
    expect(leer("packages/mcp/src/multi.ts")).not.toMatch(/SALTOS\s*=/);
    expect(leer("packages/core/src/engine/codigo.ts")).not.toMatch(/vistos\.size < (3000|5000)/);
    expect(leer("packages/core/src/pantallas.ts")).not.toMatch(/PROFUNDIDAD\s*=/);
    expect(leer("packages/parsers/src/ts-parser.ts")).not.toMatch(/vuelta < 3\b/);
    expect(leer("packages/core/src/trazabilidad.ts")).not.toMatch(/endpoints\.slice\(0, 30\)/);
  });
});
