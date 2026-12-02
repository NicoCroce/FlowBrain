import { readFileSync } from "node:fs";
import { join } from "node:path";
import type { Shape, SourceRepo } from "./types.js";

/**
 * Entries that are not HTTP (decision 197): scheduled tasks and gRPC rpcs. Each one is an endpoint with method `CRON`
 * or `GRPC`, with the evidence on the method that runs it, so the walk follows it like any endpoint. Here is what the
 * parsers share: reading the `.proto` files, recognizing a schedule and naming the entry.
 */

export interface RpcProto {
  name: string;
  line: number;
  request: string;
  response: string;
}

export interface ProtoService {
  /** `package` of the file (`orders.v1`), or empty. */
  package: string;
  name: string;
  file: string;
  line: number;
  rpcs: RpcProto[];
}

export interface Protos {
  services: ProtoService[];
  /** Messages of the `.proto` as shapes: `field` → type (`repeated X` → `X[]`; `optional` → `X | undefined`). */
  messages: Record<string, Shape>;
}

const lineOf = (t: string, i: number) => t.slice(0, i).split("\n").length;
const withoutComments = (t: string) => t.replace(/\/\*[\s\S]*?\*\//g, (m) => m.replace(/[^\n]/g, " ")).replace(/\/\/[^\n]*/g, (m) => " ".repeat(m.length));

/** `{ … }` block that starts at `from` (the brace position): its body, without the braces. */
function block(t: string, fromCommit: number): string {
  let n = 0;
  for (let i = fromCommit; i < t.length; i++) {
    if (t[i] === "{") n++;
    else if (t[i] === "}" && --n === 0) return t.slice(fromCommit + 1, i);
  }
  return t.slice(fromCommit + 1);
}

const SCALARS: Record<string, string> = { double: "number", float: "number", int32: "number", int64: "string", uint32: "number", uint64: "string", sint32: "number", sint64: "string", fixed32: "number", fixed64: "string", sfixed32: "number", sfixed64: "string", bool: "boolean", string: "string", bytes: "Uint8Array" };
const short = (type: string) => type.replace(/^\./, "").split(".").pop()!;

/** Reads the repo's `.proto` files: services with their rpcs (and the line of each) and the messages as shapes. */
export function readProtos(repo: SourceRepo): Protos {
  const out: Protos = { services: [], messages: {} };
  for (const file of repo.files.filter((a) => a.endsWith(".proto"))) {
    let t: string;
    try {
      t = withoutComments(readFileSync(join(repo.root, file), "utf8"));
    } catch {
      continue;
    }
    const pkg = /^\s*package\s+([\w.]+)\s*;/m.exec(t)?.[1] ?? "";
    for (const m of t.matchAll(/\bservice\s+(\w+)\s*\{/g)) {
      const opens = m.index! + m[0].length - 1;
      const body = block(t, opens);
      const rpcs: RpcProto[] = [];
      for (const r of body.matchAll(/\brpc\s+(\w+)\s*\(\s*(stream\s+)?([\w.]+)\s*\)\s*returns\s*\(\s*(stream\s+)?([\w.]+)\s*\)/g)) {
        rpcs.push({ name: r[1]!, line: lineOf(t, opens + 1 + r.index!), request: (r[2] ? "stream " : "") + short(r[3]!), response: (r[4] ? "stream " : "") + short(r[5]!) });
      }
      out.services.push({ package: pkg, name: m[1]!, file, line: lineOf(t, m.index!), rpcs });
    }
    // Top-level and nested messages, by short name (the one the rpcs use).
    for (const m of t.matchAll(/\bmessage\s+(\w+)\s*\{/g)) {
      const body = block(t, m.index! + m[0].length - 1).replace(/\b(message|enum|oneof)\s+\w+\s*\{[^{}]*\}/g, "");
      const shape: Shape = {};
      for (const c of body.matchAll(/(?:^|[;{\n])\s*(repeated\s+|optional\s+)?(map\s*<\s*[\w.]+\s*,\s*[\w.]+\s*>|[\w.]+)\s+(\w+)\s*=\s*\d+/g)) {
        const raw = c[2]!.replace(/\s+/g, "");
        const type = raw.startsWith("map<") ? `Record<${raw.slice(4, -1).split(",").map((x) => SCALARS[x] ?? short(x)).join(", ")}>` : (SCALARS[raw] ?? short(raw));
        shape[c[3]!] = c[1]?.startsWith("repeated") ? `${type}[]` : c[1]?.startsWith("optional") ? `${type} | undefined` : type;
      }
      out.messages[m[1]!] ??= shape;
    }
  }
  return out;
}

/** HTTP/2 path of an rpc: `/package.Service/Method`. */
export const grpcPath = (s: ProtoService, rpc: string) => `/${s.package ? `${s.package}.` : ""}${s.name}/${rpc}`;

/** The rpc of a service by the name the code uses for it: the same, or with the first letter in lowercase (grpc-js). */
export function rpcOf(s: ProtoService, method: string): RpcProto | null {
  return s.rpcs.find((r) => r.name === method) ?? s.rpcs.find((r) => r.name.toLowerCase() === method.toLowerCase()) ?? null;
}

/**
 * Proto services the code names: `proto.pkg.Greeter.service`, `GreeterService` (generated code), `GreeterClient`,
 * `'Greeter'` or `'pkg.Greeter'`. More than one if the name repeats in different packages.
 */
export function protoService(protos: Protos, name: string): ProtoService[] {
  const clean = name.replace(/\.service$/, "");
  const parts = clean.split(".");
  const short = parts.pop()!;
  const pkg = parts.join(".");
  for (const n of [short, short.replace(/(Client|Service)$/, "")]) {
    const hits = protos.services.filter((s) => s.name === n && (!pkg || s.package === pkg || pkg.endsWith(s.package) || !s.package));
    if (hits.length) return hits;
  }
  return [];
}

/** Cron expression (5 to 7 fields) or macro (`@daily`, `@every 5m`). */
export const IS_CRON = /^(?:@(?:yearly|annually|monthly|weekly|daily|midnight|hourly|reboot)|@every\s+\S+|(?:[\d*?/,LW#A-Za-z-]+\s+){4,6}[\d*?/,LW#A-Za-z-]+)$/;
export const isCron = (s: string) => IS_CRON.test(s.trim()) && /[\d*@]/.test(s);

/** Name of the entry as a path segment: `emails:send` → `emails-send`, `Tasks.clean` the same. */
export const cronPath = (name: string) => "/" + name.replace(/[^A-Za-z0-9._~@-]+/g, "-").replace(/^-+|-+$/g, "");

export interface CrontabLine {
  line: number;
  schedule: string;
  /** The console command it runs (`app:sync`, `emails:send`), if it is Symfony or Laravel. */
  command: string;
}

/**
 * Crontab lines that run a console command of the repo: in a `crontab`, a `.cron`, a Dockerfile (`echo "0 3 * * * …
 * bin/console app:x" | crontab -`), an `.ebextensions` or a script. Commented ones do not count.
 */
export function readCrontabs(repo: SourceRepo): Array<CrontabLine & { file: string }> {
  const out: Array<CrontabLine & { file: string }> = [];
  const candidate = /(^|\/)(Dockerfile[^/]*|[^/]*crontab[^/]*|[^/]*\.cron|cron\.d\/[^/]+|\.ebextensions\/[^/]+|[^/]+\.sh)$/i;
  for (const file of repo.files.filter((a) => candidate.test(a))) {
    let t: string;
    try {
      t = readFileSync(join(repo.root, file), "utf8");
    } catch {
      continue;
    }
    if (t.length > 500_000) continue;
    t.split("\n").forEach((l, i) => {
      if (/^\s*#/.test(l)) return;
      const m = /(?:^|["'\s])((?:@\w+)|(?:[\d*?/,-]+\s+){4}[\d*?/,A-Za-z-]+)\s+[^"'\n]*?\b(?:bin\/console|symfony\s+console|artisan)\s+([\w:.-]+)/.exec(l);
      if (m && isCron(m[1]!)) out.push({ file, line: i + 1, schedule: m[1]!.trim(), command: m[2]! });
    });
  }
  return out;
}

/** Schedule of an interval in milliseconds: `every 5000 ms`, or the name of what sets it if it is not a number. */
export const everyMs = (text: string) => (/^\d[\d_]*$/.test(text) ? `every ${text.replace(/_/g, "")} ms` : `every ${text} ms`);
