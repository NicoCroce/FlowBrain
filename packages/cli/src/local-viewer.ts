import { request } from "node:http";
import { samePath } from "@flowbrain/core";
import { L } from "./locale.js";
import { FINGERPRINT, VIEWER_PORT, realPath, serveViewer, type ViewerServer } from "./viewer-server.js";

/**
 * The "Open the viewer" option of the menu: the viewer served on `127.0.0.1` (with editing), not the static file.
 * It decides in this order:
 * 1. if on any of the viewer's ports there is already a FlowBrain server for this same registry and with the same code
 *    (the same fingerprint), it is reused; one for the same registry with older code is not reused and is reported (`old`);
 * 2. otherwise, one is started on the first free port from 4780;
 * 3. if that is not possible (all busy, an error while listening, or the page does not load), it falls back to the static file with the reason.
 */

export const PORT_ATTEMPTS = 10;

export type ViewerResult =
  | { mode: "reuses"; url: string }
  | { mode: "new"; url: string; server: ViewerServer; old?: string[] }
  | { mode: "static"; reason: string };

/** What the decision needs from the world: tests replace it. */
export interface LocalViewerDeps {
  /** The registry (and the code fingerprint) served by the FlowBrain viewer on that port, or null if there is none. */
  who(port: number): Promise<{ registry: string; fingerprint?: string } | null>;
  /** The fingerprint of the code that runs now (by default, `FINGERPRINT`). */
  fingerprint?: string;
  /** Listens on that port; rejects with `code: "EADDRINUSE"` if it is busy. */
  serve(port: number): Promise<ViewerServer>;
  /** Requests the page: HTTP status and, if it failed, the error the server explains. */
  page(url: string): Promise<{ status: number; error?: string }>;
  /** How to compare paths (by default, without symlinks). */
  samePath?(a: string, b: string): boolean;
}

export const candidatePorts = (base = VIEWER_PORT, attempts = PORT_ATTEMPTS): number[] =>
  Array.from({ length: attempts }, (_, i) => base + i).filter((p) => p > 0 && p <= 65535);

export async function prepareViewer(registry: string, deps: LocalViewerDeps, options: { base?: number; attempts?: number } = {}): Promise<ViewerResult> {
  const ports = candidatePorts(options.base, options.attempts);
  const same = deps.samePath ?? ((a, b) => samePath(realPath(a), realPath(b)));
  const fingerprint = deps.fingerprint ?? FINGERPRINT;
  const old: string[] = [];
  for (const p of ports) {
    const r = await deps.who(p).catch(() => null);
    if (r === null || !same(r.registry, registry)) continue;
    // Started before updating FlowBrain: it serves the old screen, so it is not reused.
    if (r.fingerprint !== fingerprint) old.push(`http://127.0.0.1:${p}/`);
    else return { mode: "reuses", url: `http://127.0.0.1:${p}/` };
  }
  for (const p of ports) {
    let s: ViewerServer;
    try {
      s = await deps.serve(p);
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code === "EADDRINUSE") continue;
      return { mode: "static", reason: L(`the server could not listen on port ${p}: ${(e as Error).message}`, `el servidor no pudo escuchar en el puerto ${p}: ${(e as Error).message}`) };
    }
    const url = s.url();
    const fetched = await deps.page(url).catch((e: Error) => ({ status: 0, error: e.message }));
    if (fetched.status !== 200) {
      await closeServer(s);
      const detail = `${fetched.status || L("no response", "sin respuesta")}${fetched.error ? `: ${fetched.error}` : ""}`;
      return { mode: "static", reason: L(`the server started but the page did not load (${detail})`, `el servidor arrancó pero la página no cargó (${detail})`) };
    }
    return { mode: "new", url, server: s, ...(old.length ? { old: old } : {}) };
  }
  return { mode: "static", reason: L(`ports ${ports[0]} to ${ports[ports.length - 1]} are taken by other programs`, `los puertos ${ports[0]} a ${ports[ports.length - 1]} están ocupados por otros programas`) };
}

export function closeServer(s: ViewerServer): Promise<void> {
  return new Promise((ok) => {
    s.server.close(() => ok());
    // Open tabs keep the connection: without this, close waits for the browser to release it.
    s.server.closeAllConnections();
  });
}

function get(url: string, ms = 1500): Promise<{ status: number; body: string }> {
  return new Promise((ok, wrong) => {
    const req = request(url, { method: "GET", timeout: ms }, (res) => {
      let body = "";
      res.setEncoding("utf8");
      res.on("data", (c: string) => (body += c));
      res.on("end", () => ok({ status: res.statusCode ?? 0, body: body }));
    });
    req.on("timeout", () => req.destroy(new Error(L("did not respond in time", "no respondió a tiempo"))));
    req.on("error", wrong);
    req.end();
  });
}

/** The real dependencies: HTTP against `127.0.0.1` and `serveViewer`. */
export function realDeps(registry: string): LocalViewerDeps {
  return {
    who: async (p) => {
      const r = await get(`http://127.0.0.1:${p}/api/who`, 400);
      if (r.status !== 200) return null;
      const j = JSON.parse(r.body) as { flowbrain?: boolean; registry?: string; fingerprint?: unknown };
      if (j.flowbrain !== true || typeof j.registry !== "string") return null;
      return { registry: j.registry, ...(typeof j.fingerprint === "string" ? { fingerprint: j.fingerprint } : {}) };
    },
    serve: (p) => serveViewer(registry, p),
    page: async (url) => {
      const r = await get(url, 60_000);
      if (r.status === 200) return { status: 200 };
      try {
        const error = (JSON.parse(r.body) as { error?: unknown }).error;
        if (typeof error === "string") return { status: r.status, error };
      } catch {
        /* no era JSON */
      }
      return { status: r.status };
    },
  };
}
