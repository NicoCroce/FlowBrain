import { describe, expect, it } from "vitest";
import { externosDeExtracciones } from "../src/index.js";

describe("externos de la extracción", () => {
  it("el mismo proveedor desde dos repos es un nodo, con las llamadas, la configuración y los servicios de los dos", () => {
    const ext = (repo: string, svc: string, env: string[], evidencia: string, clasificado = true) =>
      JSON.stringify({ repo, externos: [{ id: "ext-redis-ioredis", nombre: "Redis · ioredis", categoria: "cache", dependencia: "ioredis", env, clasificado, pagina: false, desde: [svc], usos: [{ evidencia, llamada: "redis.get" }] }] });
    const r = externosDeExtracciones([ext("repo-a", "svc-a", ["REDIS_URL"], "repo-a:src/c.ts#L4"), ext("repo-b", "svc-b", ["REDIS_PASSWORD", "REDIS_URL"], "repo-b:src/d.ts#L9", false), "no es json"]);
    expect(r).toEqual([
      {
        id: "ext-redis-ioredis", nombre: "Redis · ioredis", categoria: "cache", dependencia: "ioredis", clasificado: false, pagina: false,
        env: ["REDIS_PASSWORD", "REDIS_URL"],
        desde: [{ repo: "repo-a", svc: "svc-a" }, { repo: "repo-b", svc: "svc-b" }],
        usos: [{ evidencia: "repo-a:src/c.ts#L4", llamada: "redis.get" }, { evidencia: "repo-b:src/d.ts#L9", llamada: "redis.get" }],
      },
    ]);
  });

  it("descarta ids que no son de un externo", () => {
    expect(externosDeExtracciones([JSON.stringify({ repo: "r", externos: [{ id: "svc-x", nombre: "x", categoria: "mail", dependencia: "x", clasificado: true, pagina: false, desde: [], usos: [] }] })])).toEqual([]);
  });
});
