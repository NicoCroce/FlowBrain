import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { cargarContexto, stringifyCanonical } from "@flowbrain/core";
import { crearServidor } from "@flowbrain/mcp";
import type { Medicion } from "./medir.js";

/**
 * Golden de punta a punta (dec. 297): sobre cada stack del banco, lo que el servidor MCP real responde (por un
 * transporte en memoria, con su paginado por defecto) a `recorrido` y `trazabilidad` de cada endpoint y entrada, e
 * `impacto` de cada tabla. Cualquier cambio en parsers, compilador, motor o forma de las respuestas cambia este archivo:
 * si el cambio es a propósito, `pnpm bench --golden` lo reescribe y el diff queda en el commit.
 */
export const ARCHIVO_GOLDEN = "golden-mcp.json";

export async function respuestasMcp(m: Medicion): Promise<Record<string, unknown>> {
  const ctx = await cargarContexto(m.brain);
  const server = crearServidor(async () => ctx);
  const [a, b] = InMemoryTransport.createLinkedPair();
  await server.connect(a);
  const c = new Client({ name: "golden", version: "1" });
  await c.connect(b);
  const llamar = async (name: string, args: Record<string, unknown>) => {
    const r = (await c.callTool({ name, arguments: args })) as { content: Array<{ text: string }>; isError?: boolean };
    // Los fixtures viven dentro del repo de FlowBrain: el commit del índice y los cambios sin commitear son los de este
    // repo en el momento de correr, no del stack. Se normalizan para que el golden no cambie con cada commit.
    const texto = r.content
      .map((x) => x.text)
      .join("")
      .split(m.brain)
      .join("<brain>")
      .replace(/("repo-[\w-]+":\s*)"[0-9a-f]{12}"/g, '$1"<commit>"');
    let respuesta: unknown = texto;
    try {
      // El aviso de cambios sin commitear depende de cómo esté este repo al correr: no va al golden.
      respuesta = JSON.parse(texto, (k, v) => (k === "avisos" && Array.isArray(v) ? v.filter((a) => !(typeof a === "string" && / uncommitted changes on top of /.test(a))) : v));
    } catch {
      /* un error del MCP viene como texto */
    }
    return { error: !!r.isError, respuesta };
  };
  const out: Record<string, unknown> = {};
  const endpoints = m.graph.nodes.filter((n) => n.tipo === "endpoint").map((n) => n.id).sort();
  const tablas = m.graph.nodes.filter((n) => n.tipo === "tabla").map((n) => n.id).sort();
  for (const id of endpoints) {
    const [, metodo, ruta] = /^[^:]+:([A-Z]+):(.*)$/.exec(id)!;
    out[`recorrido ${metodo} ${ruta}`] = await llamar("recorrido", { desde: `${metodo} ${ruta}` });
    out[`trazabilidad ${id}`] = await llamar("trazabilidad", { nodo: id });
  }
  for (const id of tablas) out[`impacto ${id}`] = await llamar("impacto", { pieza: id });
  await c.close();
  return out;
}

export const leerGolden = (dirStack: string) => readFile(join(dirStack, ARCHIVO_GOLDEN), "utf8").then((t) => JSON.parse(t) as Record<string, unknown>, () => null);
export const escribirGolden = (dirStack: string, r: Record<string, unknown>) => writeFile(join(dirStack, ARCHIVO_GOLDEN), stringifyCanonical(r));
