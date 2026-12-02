import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { parse } from "yaml";
import { z } from "zod";

/**
 * Known-truth bench (dec. 291): a small project per stack with its expected graph, labeled by hand by reading the
 * fixture code, in `fixtures/bench/<stack>/truth.yaml`. Each relation type is an exhaustive list within its scope: what
 * FlowBrain asserts that is not in the list counts as a false positive.
 */

/** Relation types that are measured, in the order of the table. */
export const TYPES = ["endpoint", "entry", "handler", "call", "on_failure", "access", "column", "http", "wrapper", "endpoint_table"] as const;
export type RelationType = (typeof TYPES)[number];

/** What each type is, for the README table and the report. */
export const WHAT_IS: Record<RelationType, string> = {
  endpoint: "HTTP endpoints (method + full path)",
  entry: "Non-HTTP entry points (queue, event, command, cron)",
  handler: "Endpoint → the method that serves it",
  call: "Calls between methods of the repo",
  on_failure: "Calls that only happen on the error path",
  access: "Method → table it reads or writes",
  column: "Method → column it reads or writes",
  http: "Front-end call → back-end endpoint",
  wrapper: "Endpoint → guard/middleware that wraps it (with role)",
  endpoint_table: "Endpoint → table it reaches end to end",
};

const List = z.array(z.string().min(1)).default([]);
const TruthSchema = z
  .object({
    stack: z.string().min(1),
    description: z.string().min(1),
    /** Folders in `repos/`, in the order they are indexed (the backs before the front that calls them). */
    repos: z.array(z.object({ id: z.string().regex(/^[a-z0-9-]+$/), svc: z.string().regex(/^[a-z0-9-]+$/) }).strict()).min(1),
    tables: z.array(z.string().min(1)).default([]),
    /**
     * The hard things the fixture has on purpose (inheritance, injected interface, bus, inline, mounts, `any`, dead
     * code…).
     */
    pitfalls: z.array(z.string().min(1)).default([]),
    endpoint: List,
    entry: List,
    handler: List,
    call: List,
    on_failure: List,
    access: List,
    column: List,
    http: List,
    wrapper: List,
    endpoint_table: List,
    /**
     * Relations that do not exist and must not be asserted: `type: relation`. They are counted apart
     * (`assertedNegatives`).
     */
    no: List,
  })
  .strict();
export type Truth = z.infer<typeof TruthSchema>;

export async function readTruth(dir: string): Promise<Truth> {
  const text = await readFile(join(dir, "truth.yaml"), "utf8");
  const r = TruthSchema.safeParse(parse(text));
  if (!r.success) throw new Error(`${dir}/truth.yaml: ${r.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; ")}`);
  const v = r.data;
  for (const n of v.no) {
    const type = n.slice(0, n.indexOf(":"));
    if (!(TYPES as readonly string[]).includes(type)) throw new Error(`${dir}/truth.yaml: no: "${n}" must start with a relation type`);
  }
  for (const t of TYPES) {
    const seen = new Set<string>();
    for (const x of v[t]) {
      const k = normalizeRelation(t, x);
      if (seen.has(k)) throw new Error(`${dir}/truth.yaml: ${t}: duplicated "${x}"`);
      seen.add(k);
    }
  }
  return v;
}

/**
 * Path without parameter names (`/users/{}`), without trailing slash or query, in lowercase: each framework names
 * parameters differently, and Express, ASP.NET and Rails route case-insensitively (`[controller]` leaves
 * `/api/Bookings`).
 */
export function normalizePath(path: string): string {
  let r = path.split("?")[0]!.toLowerCase().replace(/\{[^}]*\}|:[A-Za-z_][A-Za-z0-9_]*|<[^>]+>|\*/g, "{}");
  if (!r.startsWith("/")) r = `/${r}`;
  r = r.replace(/\/+/g, "/");
  if (r.length > 1) r = r.replace(/\/$/, "");
  return r;
}

/** `GET /a/:id` → `GET /a/{}`. */
export function normalizeEndpoint(e: string): string {
  const m = /^([A-Z]+)\s+(\S+)$/.exec(e.trim());
  return m ? `${m[1]} ${normalizePath(m[2]!)}` : e.trim();
}

/**
 * An entry that is not HTTP: a queue is compared by the queue (`QUEUE /emails/SendEmail` → `QUEUE /emails`; the job is
 * told by the handler), the rest as an endpoint.
 */
export function normalizeEntry(e: string): string {
  const n = normalizeEndpoint(e);
  return /^QUEUE \//.test(n) ? n.replace(/^(QUEUE \/[^/]+).*$/, "$1") : n;
}

/**
 * Name of a wrapper piece without arguments and in lowercase: `passport.authenticate('jwt')` → `passport.authenticate`,
 * `auth:sanctum` → `auth`, `throttle:10,1` → `throttle` (arguments are not compared).
 */
export const normalizePiece = (n: string) => n.replace(/\(.*$/s, "").replace(/^@/, "").replace(/^([\w.-]+):.*$/s, "$1").replace(/\s+/g, "").toLowerCase();

/** Canonical form of a hand-written or computed relation, for comparison. */
export function normalizeRelation(type: RelationType, x: string): string {
  const s = x.trim().replace(/\s+/g, " ");
  switch (type) {
    case "endpoint":
      return normalizeEndpoint(s);
    case "entry":
      return normalizeEntry(s);
    case "handler": {
      const [e, h] = s.split(" -> ");
      return `${/^(QUEUE|EVENT|COMMAND|CRON|GRPC) /.test(e!) ? normalizeEntry(e!) : normalizeEndpoint(e!)} -> ${h}`;
    }
    case "http": {
      const [d, e] = s.split(" -> ");
      return `${d} -> ${normalizeEndpoint(e!)}`;
    }
    case "wrapper": {
      const [e, p] = s.split(" -> ");
      const i = p!.lastIndexOf(":");
      return `${normalizeEndpoint(e!)} -> ${normalizePiece(p!.slice(0, i))}:${p!.slice(i + 1)}`;
    }
    case "endpoint_table": {
      const m = /^([A-Z]+ \S+) (reads|writes) (\S+)$/.exec(s);
      return m ? `${normalizeEndpoint(m[1]!)} ${m[2]} ${m[3]}` : s;
    }
    default:
      return s;
  }
}
