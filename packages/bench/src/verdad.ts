import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { parse } from "yaml";
import { z } from "zod";

/**
 * Banco de verdad conocida (dec. 291): un proyecto chico por stack con su grafo esperado, etiquetado a mano leyendo el
 * código del fixture, en `fixtures/banco/<stack>/verdad.yaml`. Cada tipo de relación es una lista exhaustiva dentro de su
 * alcance: lo que FlowBrain afirme y no esté en la lista cuenta como falso positivo.
 */

/** Tipos de relación que se miden, en el orden de la tabla. */
export const TIPOS = ["endpoint", "entrada", "handler", "llamada", "si_falla", "acceso", "columna", "http", "envoltura", "endpoint_tabla"] as const;
export type TipoRelacion = (typeof TIPOS)[number];

/** Qué es cada tipo, para la tabla del README y el informe. */
export const QUE_ES: Record<TipoRelacion, string> = {
  endpoint: "HTTP endpoints (method + full path)",
  entrada: "Non-HTTP entry points (queue, event, command, cron)",
  handler: "Endpoint → the method that serves it",
  llamada: "Calls between methods of the repo",
  si_falla: "Calls that only happen on the error path",
  acceso: "Method → table it reads or writes",
  columna: "Method → column it reads or writes",
  http: "Front-end call → back-end endpoint",
  envoltura: "Endpoint → guard/middleware that wraps it (with role)",
  endpoint_tabla: "Endpoint → table it reaches end to end",
};

const Lista = z.array(z.string().min(1)).default([]);
const VerdadSchema = z
  .object({
    stack: z.string().min(1),
    descripcion: z.string().min(1),
    /** Carpetas en `repos/`, en el orden en que se indexan (los backs antes que el front que los llama). */
    repos: z.array(z.object({ id: z.string().regex(/^[a-z0-9-]+$/), svc: z.string().regex(/^[a-z0-9-]+$/) }).strict()).min(1),
    tablas: z.array(z.string().min(1)).default([]),
    /** Lo difícil que el fixture tiene a propósito (herencia, interfaz inyectada, bus, en línea, montajes, `any`, código muerto…). */
    trampas: z.array(z.string().min(1)).default([]),
    endpoint: Lista,
    entrada: Lista,
    handler: Lista,
    llamada: Lista,
    si_falla: Lista,
    acceso: Lista,
    columna: Lista,
    http: Lista,
    envoltura: Lista,
    endpoint_tabla: Lista,
    /** Relaciones que no existen y no hay que afirmar: `tipo: relación`. Se cuentan aparte (`negativasAfirmadas`). */
    no: Lista,
  })
  .strict();
export type Verdad = z.infer<typeof VerdadSchema>;

export async function leerVerdad(dir: string): Promise<Verdad> {
  const texto = await readFile(join(dir, "verdad.yaml"), "utf8");
  const r = VerdadSchema.safeParse(parse(texto));
  if (!r.success) throw new Error(`${dir}/verdad.yaml: ${r.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; ")}`);
  const v = r.data;
  for (const n of v.no) {
    const tipo = n.slice(0, n.indexOf(":"));
    if (!(TIPOS as readonly string[]).includes(tipo)) throw new Error(`${dir}/verdad.yaml: no: "${n}" must start with a relation type`);
  }
  for (const t of TIPOS) {
    const vistos = new Set<string>();
    for (const x of v[t]) {
      const k = normalizarRelacion(t, x);
      if (vistos.has(k)) throw new Error(`${dir}/verdad.yaml: ${t}: duplicated "${x}"`);
      vistos.add(k);
    }
  }
  return v;
}

/**
 * Ruta sin nombres de parámetros (`/users/{}`), sin barra final ni query, en minúsculas: cada framework nombra distinto
 * los parámetros, y Express, ASP.NET y Rails rutean sin distinguir mayúsculas (`[controller]` deja `/api/Bookings`).
 */
export function normalizarRuta(ruta: string): string {
  let r = ruta.split("?")[0]!.toLowerCase().replace(/\{[^}]*\}|:[A-Za-z_][A-Za-z0-9_]*|<[^>]+>|\*/g, "{}");
  if (!r.startsWith("/")) r = `/${r}`;
  r = r.replace(/\/+/g, "/");
  if (r.length > 1) r = r.replace(/\/$/, "");
  return r;
}

/** `GET /a/:id` → `GET /a/{}`. */
export function normalizarEndpoint(e: string): string {
  const m = /^([A-Z]+)\s+(\S+)$/.exec(e.trim());
  return m ? `${m[1]} ${normalizarRuta(m[2]!)}` : e.trim();
}

/**
 * Una entrada que no es HTTP: una cola se compara por la cola (`COLA /emails/SendEmail` → `COLA /emails`; el trabajo lo
 * dice el handler), el resto como un endpoint.
 */
export function normalizarEntrada(e: string): string {
  const n = normalizarEndpoint(e);
  return /^COLA \//.test(n) ? n.replace(/^(COLA \/[^/]+).*$/, "$1") : n;
}

/**
 * Nombre de una pieza de la envoltura sin argumentos y en minúsculas: `passport.authenticate('jwt')` →
 * `passport.authenticate`, `auth:sanctum` → `auth`, `throttle:10,1` → `throttle` (los argumentos no se comparan).
 */
export const normalizarPieza = (n: string) => n.replace(/\(.*$/s, "").replace(/^@/, "").replace(/^([\w.-]+):.*$/s, "$1").replace(/\s+/g, "").toLowerCase();

/** Forma canónica de una relación escrita a mano o calculada, para comparar. */
export function normalizarRelacion(tipo: TipoRelacion, x: string): string {
  const s = x.trim().replace(/\s+/g, " ");
  switch (tipo) {
    case "endpoint":
      return normalizarEndpoint(s);
    case "entrada":
      return normalizarEntrada(s);
    case "handler": {
      const [e, h] = s.split(" -> ");
      return `${/^(COLA|EVENTO|COMANDO|CRON|GRPC) /.test(e!) ? normalizarEntrada(e!) : normalizarEndpoint(e!)} -> ${h}`;
    }
    case "http": {
      const [d, e] = s.split(" -> ");
      return `${d} -> ${normalizarEndpoint(e!)}`;
    }
    case "envoltura": {
      const [e, p] = s.split(" -> ");
      const i = p!.lastIndexOf(":");
      return `${normalizarEndpoint(e!)} -> ${normalizarPieza(p!.slice(0, i))}:${p!.slice(i + 1)}`;
    }
    case "endpoint_tabla": {
      const m = /^([A-Z]+ \S+) (lee|escribe) (\S+)$/.exec(s);
      return m ? `${normalizarEndpoint(m[1]!)} ${m[2]} ${m[3]}` : s;
    }
    default:
      return s;
  }
}
