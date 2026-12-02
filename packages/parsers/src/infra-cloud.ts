import { readFileSync } from "node:fs";
import { join, posix } from "node:path";
import { parse, parseAllDocuments } from "yaml";
import { cmp, cleanUrl, METHODS } from "@flowbrain/core";
import { packageOf, type RawEndpoint, type RawEvent, type RawInfra, type SourceRepo } from "./types.js";
import { base, short, dir, escape, isMap, keyLine, lineOf, list, text, type Dict } from "./infra-common.js";
import { cronPath } from "./entrypoints.js";

/**
 * Cloud deployment infrastructure, read without executing anything: Kubernetes manifests, Helm charts (not rendered),
 * Terraform and serverless functions (Serverless Framework and AWS SAM). From variables, `ConfigMap` and `Secret` only
 * the names come out, never a value. An http event of a function is also an endpoint, served by the code function its
 * `handler` names when it is in the repo; a queue it consumes from, a consumed event.
 */

type Item = Omit<RawInfra, "package">;
export interface Cloud {
  infra: RawInfra[];
  endpoints: RawEndpoint[];
  events: RawEvent[];
}

const IS_TF = (a: string) => /\.tf$/i.test(a);
const IS_YAML = (a: string) => /\.ya?ml$/i.test(a);
const IS_CHART = (a: string) => base(a) === "Chart.yaml";
const IS_SERVERLESS = (a: string) => /^serverless\.ya?ml$/i.test(base(a));
/** Files that may bring cloud infrastructure (YAMLs are confirmed by their content). */
export const IS_CLOUD = (a: string) => IS_TF(a) || IS_YAML(a);

const YAML = { logLevel: "silent", merge: true } as const;
const withoutQuotes = (s: string) => s.trim().replace(/^"(.*)"$/s, "$1");
const withSlash = (r: string) => "/" + r.trim().replace(/^\/+/, "");
/** API Gateway's `{proxy+}` catches everything that follows: it is a prefix, not an endpoint. */
const catchAll = (r: string) => /\{[^}]*\+\}/.test(r) || r === "/*" || r === "*";
const prefixOf = (r: string) => r.replace(/\/?\{[^}]*\+\}.*$|\/?\*$/, "") || "/";

// ---------- A function's handler: where it is in the repo ----------

const EXT = [".ts", ".mts", ".js", ".mjs", ".cjs", ".py"];

function functionLine(t: string, file: string, fn: string): number | null {
  const f = escape(fn);
  const patterns = file.endsWith(".py")
    ? [new RegExp(`^[ \\t]*(?:async\\s+)?def\\s+${f}\\s*\\(`, "m")]
    : file.endsWith(".java")
      ? [new RegExp(`\\b${f}\\s*\\(`)]
      : [
          new RegExp(`^[ \\t]*export\\s+(?:default\\s+)?(?:async\\s+)?function\\s*\\*?\\s*${f}\\b`, "m"),
          new RegExp(`^[ \\t]*export\\s+(?:const|let|var)\\s+${f}\\b`, "m"),
          new RegExp(`^[ \\t]*(?:module\\.)?exports\\.${f}\\s*=`, "m"),
          new RegExp(`^[ \\t]*(?:async\\s+)?function\\s*\\*?\\s*${f}\\b|^[ \\t]*(?:const|let|var)\\s+${f}\\s*=`, "m"),
        ];
  for (const p of patterns) {
    const i = t.search(p);
    if (i >= 0) return t.slice(0, i).split("\n").length;
  }
  return null;
}

/** `src/handlers/users.list` → `src/handlers/users.ts`, function `list`; `app.lambda_handler` → `app.py`. */
function locateHandler(files: Set<string>, read: (a: string) => string | null, root: string, handler: string): { file: string; line: number; name: string } | null {
  const java = /^([\w.$]+)::(\w+)$/.exec(handler);
  const options: Array<{ file: string; name: string }> = [];
  if (java) {
    const suffix = java[1]!.replace(/\./g, "/") + ".java";
    for (const a of files) if (a === suffix || a.endsWith("/" + suffix)) options.push({ file: a, name: java[2]! });
  } else {
    const i = handler.lastIndexOf(".");
    if (i <= 0) return null;
    const module = handler.slice(0, i), name = handler.slice(i + 1);
    for (const m of new Set([module, module.replace(/\./g, "/")]))
      for (const e of EXT) options.push({ file: posix.normalize(posix.join(root || ".", m + e)), name });
  }
  for (const o of options) {
    if (!files.has(o.file)) continue;
    const t = read(o.file);
    const line = t === null ? null : functionLine(t, o.file, o.name);
    if (line !== null) return { file: o.file, line, name: o.name };
  }
  return null;
}

/** Gathers what comes out of a serverless function (Serverless Framework or SAM). */
interface ServerlessFunction {
  name: string;
  line: number;
  handler: string | null;
  root: string;
  runtime: string | null;
  http: Array<{ method: string; path: string }>;
  others: string[];
  queues: Array<{ class: "queue" | "theme"; name: string }>;
  /** Scheduled events (`schedule`, `Schedule`): each one is a `CRON` entry served by the handler. */
  schedules: string[];
  variables: string[];
}

function emitFunction(f: ServerlessFunction, file: string, ctx: Ctx) {
  const loc = f.handler ? locateHandler(ctx.files, ctx.read, f.root, f.handler) : null;
  const detail: string[] = [];
  if (f.handler) detail.push(`handler ${f.handler}${loc ? ` → ${loc.file}#L${loc.line}` : " (not found in the repo)"}`);
  if (f.runtime) detail.push(`runtime ${f.runtime}`);
  const routeList: NonNullable<RawInfra["paths"]> = [];
  for (const h of f.http) {
    detail.push(`http ${h.method} ${h.path}`);
    const method = h.method.toUpperCase();
    if (catchAll(h.path) || !(METHODS as readonly string[]).includes(method)) {
      routeList.push({ ...((METHODS as readonly string[]).includes(method) ? { method } : {}), path: prefixOf(h.path), prefix: true });
      continue;
    }
    routeList.push({ method, path: h.path, prefix: false });
    const where = loc ? { file: loc.file, line: loc.line } : { file, line: f.line };
    ctx.endpoints.push({ package: packageOf(ctx.repo, file), method, path: h.path, request: null, response: null, ...where, origin: "infra-parser" });
  }
  for (const c of f.queues) {
    detail.push(`${c.class} ${c.name}`);
    const where = loc ? { file: loc.file, line: loc.line } : { file, line: f.line };
    ctx.events.push({ package: packageOf(ctx.repo, file), ...where, name: c.name, direction: "consumes" });
  }
  // A scheduled event is a `CRON` entry served by the handler, as an http event is an endpoint.
  f.schedules.forEach((h, i) => {
    detail.push(`scheduled ${h}`);
    const where = loc ? { file: loc.file, line: loc.line } : { file, line: f.line };
    ctx.endpoints.push({ package: packageOf(ctx.repo, file), method: "CRON", path: cronPath(f.schedules.length > 1 ? `${f.name}-${i + 1}` : f.name), request: null, response: null, ...where, origin: "infra-parser", schedule: h });
  });
  detail.push(...f.others, ...[...new Set(f.variables)].sort(cmp).map((v) => `variable ${v}`));
  ctx.items.push({ file, line: f.line, class: "function", name: f.name, detail, ...(routeList.length ? { paths: routeList } : {}), ...(loc ? { handler: loc } : {}) });
}

interface Ctx {
  repo: SourceRepo;
  files: Set<string>;
  read: (a: string) => string | null;
  items: Item[];
  endpoints: RawEndpoint[];
  events: RawEvent[];
}

/** Name of a queue or topic: from an ARN, `!GetAtt Queue.Arn`, `{ Ref: Queue }` or a resource of the same template. */
function resourceName(v: unknown, resources: Dict, property: string): string | null {
  if (isMap(v)) {
    const r = v["Fn::GetAtt"] ?? v["Ref"] ?? v["arn"] ?? v["topicName"] ?? v["queueName"];
    return r === undefined ? null : resourceName(r, resources, property);
  }
  if (Array.isArray(v)) return v.length ? resourceName(v[0], resources, property) : null;
  const s = text(v);
  if (!s) return null;
  const logical = s.split(".")[0]!;
  const r = resources[logical];
  if (isMap(r)) {
    const p = isMap(r["Properties"]) ? text(r["Properties"][property]) : null;
    return p && !p.includes("${") ? p : logical;
  }
  if (s.startsWith("arn:")) return s.slice(s.lastIndexOf(":") + 1);
  return s.includes("${") ? null : s;
}

// ---------- Serverless Framework ----------

function serverless(t: string, file: string, ctx: Ctx) {
  const doc = parse(t, YAML) as unknown;
  if (!isMap(doc)) return;
  const prov = isMap(doc["provider"]) ? doc["provider"] : {};
  const resources = isMap(doc["resources"]) && isMap(doc["resources"]["Resources"]) ? doc["resources"]["Resources"] : {};
  const envProv = isMap(prov["environment"]) ? Object.keys(prov["environment"]) : [];
  const functions = isMap(doc["functions"]) ? doc["functions"] : {};
  const service = text(doc["service"]) ?? (isMap(doc["service"]) ? text(doc["service"]["name"]) : null);
  const fromCommit = Math.max(t.search(/^functions\s*:/m), 0);
  ctx.items.push({
    file,
    line: keyLine(t, "service"),
    class: "function",
    name: `serverless ${service ?? base(file)}`,
    detail: [
      ...(text(prov["name"]) ? [`provider ${text(prov["name"])}`] : []),
      ...(text(prov["runtime"]) ? [`runtime ${text(prov["runtime"])}`] : []),
      `${Object.keys(functions).length} functions`,
      ...envProv.sort(cmp).map((v) => `variable ${v}`),
    ],
  });
  for (const [name, f] of Object.entries(functions)) {
    if (!isMap(f)) continue;
    const fn: ServerlessFunction = { name, line: keyLine(t, name, fromCommit), handler: text(f["handler"]), root: dir(file), runtime: text(f["runtime"]), http: [], others: [], queues: [], schedules: [], variables: isMap(f["environment"]) ? Object.keys(f["environment"]) : [] };
    if (text(f["image"])) fn.others.push(`image ${text(f["image"])}`);
    for (const e of list(f["events"])) {
      if (!isMap(e)) continue;
      const [type, v] = Object.entries(e)[0] ?? [];
      if (!type) continue;
      if (type === "http" || type === "httpApi") {
        if (typeof v === "string") {
          const [m, r] = v.trim() === "*" ? ["ANY", "*"] : v.trim().split(/\s+/);
          if (m && r) fn.http.push({ method: m.toUpperCase() === "*" ? "ANY" : m.toUpperCase(), path: r === "*" ? "*" : withSlash(r) });
        } else if (isMap(v) && text(v["path"])) {
          const m = (text(v["method"]) ?? "ANY").toUpperCase();
          fn.http.push({ method: m === "*" ? "ANY" : m, path: text(v["path"]) === "*" ? "*" : withSlash(text(v["path"])!) });
        }
      } else if (type === "schedule") {
        const hs = text(v) ? [text(v)!] : isMap(v) ? list(v["rate"] ?? v["schedule"]).map(String) : [];
        if (hs.length) fn.schedules.push(...hs);
        else fn.others.push("scheduled");
      } else if (type === "sqs" || type === "sns") {
        const n = resourceName(v, resources, type === "sqs" ? "QueueName" : "TopicName");
        if (n) fn.queues.push({ class: type === "sqs" ? "queue" : "theme", name: n });
        else fn.others.push(`event ${type} (name built at deploy time)`);
      } else fn.others.push(`event ${type}`);
    }
    emitFunction(fn, file, ctx);
  }
}

// ---------- AWS SAM / CloudFormation ----------

function sam(t: string, file: string, ctx: Ctx) {
  const doc = parse(t, YAML) as unknown;
  if (!isMap(doc) || !isMap(doc["Resources"])) return;
  const resources = doc["Resources"];
  const glob = isMap(doc["Globals"]) && isMap(doc["Globals"]["Function"]) ? doc["Globals"]["Function"] : {};
  const fromCommit = Math.max(t.search(/^Resources\s*:/m), 0);
  const variablesOf = (p: Dict) => (isMap(p["Environment"]) && isMap(p["Environment"]["Variables"]) ? Object.keys(p["Environment"]["Variables"]) : []);
  for (const [id, r] of Object.entries(resources)) {
    if (!isMap(r) || !["AWS::Serverless::Function", "AWS::Lambda::Function"].includes(String(r["Type"]))) continue;
    const p = isMap(r["Properties"]) ? r["Properties"] : {};
    const codeUri = text(p["CodeUri"]) ?? text(glob["CodeUri"]) ?? "";
    const fn: ServerlessFunction = {
      name: id,
      line: keyLine(t, id, fromCommit),
      handler: text(p["Handler"]) ?? text(glob["Handler"]),
      root: posix.normalize(posix.join(dir(file) || ".", codeUri)).replace(/^\.\/?$|\/$/g, ""),
      runtime: text(p["Runtime"]) ?? text(glob["Runtime"]),
      http: [],
      others: [],
      queues: [],
      schedules: [],
      variables: [...variablesOf(glob), ...variablesOf(p)],
    };
    if (text(p["FunctionName"])) fn.others.push(`name ${text(p["FunctionName"])}`);
    for (const e of Object.values(isMap(p["Events"]) ? p["Events"] : {})) {
      if (!isMap(e)) continue;
      const type = String(e["Type"] ?? "");
      const ep = isMap(e["Properties"]) ? e["Properties"] : {};
      if (type === "Api" || type === "HttpApi") {
        const path = text(ep["Path"]);
        const m = (text(ep["Method"]) ?? "ANY").toUpperCase();
        if (path) fn.http.push({ method: m === "*" ? "ANY" : m, path: withSlash(path) });
        else fn.others.push(`event ${type} (all routes)`);
      } else if (type === "Schedule" || type === "ScheduleV2") {
        const h = text(ep["Schedule"]) ?? text(ep["ScheduleExpression"]);
        if (h) fn.schedules.push(h);
        else fn.others.push("scheduled");
      } else if (type === "SQS" || type === "SNS") {
        const n = resourceName(type === "SQS" ? ep["Queue"] : ep["Topic"], resources, type === "SQS" ? "QueueName" : "TopicName");
        if (n) fn.queues.push({ class: type === "SQS" ? "queue" : "theme", name: n });
        else fn.others.push(`event ${type}`);
      } else if (type) fn.others.push(`event ${type}`);
    }
    emitFunction(fn, file, ctx);
  }
}

// ---------- Kubernetes ----------

const LOADS = new Set(["Deployment", "StatefulSet", "DaemonSet", "ReplicaSet", "Job", "CronJob", "Pod"]);

function containers(pod: Dict): string[] {
  const out: string[] = [];
  for (const c of [...list(pod["initContainers"]), ...list(pod["containers"])]) {
    if (!isMap(c)) continue;
    out.push(`container ${text(c["name"]) ?? "?"}: image ${text(c["image"]) ?? "?"}`);
    for (const p of list(c["ports"])) if (isMap(p) && p["containerPort"] !== undefined) out.push(`port ${String(p["containerPort"])}`);
    // Only the command: the arguments may carry a key.
    if (c["command"]) out.push(`command ${short(list(c["command"]).map(String).join(" "))}`);
    for (const e of list(c["env"])) {
      if (!isMap(e) || !text(e["name"])) continue;
      const vf = isMap(e["valueFrom"]) ? e["valueFrom"] : null;
      const sk = vf && isMap(vf["secretKeyRef"]) ? `Secret ${String(vf["secretKeyRef"]["name"])}` : vf && isMap(vf["configMapKeyRef"]) ? `ConfigMap ${String(vf["configMapKeyRef"]["name"])}` : null;
      out.push(`variable ${text(e["name"])}${sk ? ` (from ${sk})` : ""}`);
    }
    for (const f of list(c["envFrom"])) {
      if (!isMap(f)) continue;
      if (isMap(f["configMapRef"])) out.push(`variables from ConfigMap ${String(f["configMapRef"]["name"])}`);
      if (isMap(f["secretRef"])) out.push(`variables from Secret ${String(f["secretRef"]["name"])}`);
    }
  }
  return [...new Set(out)];
}

function kubernetes(t: string, file: string, ctx: Ctx) {
  for (const d of parseAllDocuments(t, YAML) as unknown as Array<{ toJS(): unknown; contents?: { range?: number[] } | null }>) {
    const o = d.toJS() as unknown;
    if (!isMap(o) || typeof o["kind"] !== "string" || typeof o["apiVersion"] !== "string") continue;
    const fromCommit = d.contents?.range?.[0] ?? 0;
    const kind = o["kind"];
    const meta = isMap(o["metadata"]) ? o["metadata"] : {};
    const name = text(meta["name"]) ?? "?";
    const tags = isMap(meta["labels"]) ? meta["labels"] : {};
    const spec = isMap(o["spec"]) ? o["spec"] : {};
    const line = lineOf(t, /^kind\s*:/m, fromCommit);
    const ns = text(meta["namespace"]) ? [`namespace ${text(meta["namespace"])}`] : [];
    const app = (m: Dict) => text(m["app"]) ?? text(m["app.kubernetes.io/name"]);
    if (LOADS.has(kind)) {
      const template = kind === "CronJob" ? (spec["jobTemplate"] as Dict | undefined)?.["spec"] : spec;
      const pod = kind === "Pod" ? spec : isMap(template) && isMap(template["template"]) && isMap(template["template"]["spec"]) ? template["template"]["spec"] : {};
      const detail = [...ns, ...(spec["replicas"] !== undefined ? [`replicas ${String(spec["replicas"])}`] : []), ...(text(spec["schedule"]) ? [`scheduled ${text(spec["schedule"])}`] : []), ...containers(pod)];
      ctx.items.push({ file, line, class: "kubernetes", name: `${kind} ${name}`, detail, service: app(tags) ?? name });
    } else if (kind === "Service") {
      const sel = isMap(spec["selector"]) ? spec["selector"] : {};
      const detail = [...ns, ...(text(spec["type"]) ? [`type ${text(spec["type"])}`] : []), ...list(spec["ports"]).flatMap((p) => (isMap(p) ? [`port ${String(p["port"])}${p["targetPort"] !== undefined ? ` → ${String(p["targetPort"])}` : ""}`] : []))];
      ctx.items.push({ file, line, class: "kubernetes", name: `Service ${name}`, detail, service: app(sel) ?? name });
    } else if (kind === "Ingress") {
      const annot = isMap(meta["annotations"]) ? meta["annotations"] : {};
      const rewrites = Object.entries(annot).find(([k]) => /rewrite-target$/.test(k))?.[1];
      const backend = (b: unknown): [string, string] | null => {
        if (!isMap(b)) return null;
        if (isMap(b["service"])) {
          const port = isMap(b["service"]["port"]) ? (b["service"]["port"]["number"] ?? b["service"]["port"]["name"]) : undefined;
          return [String(b["service"]["name"]), port === undefined ? "" : String(port)];
        }
        return b["serviceName"] ? [String(b["serviceName"]), b["servicePort"] === undefined ? "" : String(b["servicePort"])] : null;
      };
      const def = backend(spec["defaultBackend"] ?? spec["backend"]);
      if (def) ctx.items.push({ file, line, class: "kubernetes", name: `Ingress ${name} (default)`, detail: [...ns, `→ ${def[0]}${def[1] ? `:${def[1]}` : ""}`], target: def[0], paths: [{ path: "/", prefix: true }] });
      for (const rule of list(spec["rules"])) {
        if (!isMap(rule)) continue;
        const host = text(rule["host"]);
        for (const p of list(isMap(rule["http"]) ? rule["http"]["paths"] : [])) {
          if (!isMap(p)) continue;
          const b = backend(p["backend"]);
          const path = text(p["path"]) ?? "/";
          if (!b) continue;
          // With rewrite-target the service receives the path without the prefix: its endpoints hang from the root.
          const pathInService = rewrites !== undefined ? "/" : path.replace(/\(.*$/, "") || "/";
          ctx.items.push({
            file,
            line: lineOf(t, new RegExp(`path\\s*:\\s*['"]?${escape(path)}['"]?\\s*$`, "m"), fromCommit),
            class: "kubernetes",
            name: `Ingress ${name} ${host ?? ""}${path}`,
            detail: [...ns, `→ ${b[0]}${b[1] ? `:${b[1]}` : ""}`, ...(host ? [`host ${host}`] : []), ...(text(p["pathType"]) ? [`type ${text(p["pathType"])}`] : []), ...(rewrites !== undefined ? [`rewrites to ${String(rewrites)}`] : [])],
            target: b[0],
            paths: [{ path: pathInService, prefix: text(p["pathType"]) !== "Exact" }],
          });
        }
      }
    } else if (kind === "ConfigMap" || kind === "Secret") {
      // Only the keys: the value of a Secret (or of a ConfigMap with something sensitive) never reaches the brain.
      const keys = [...Object.keys(isMap(o["data"]) ? o["data"] : {}), ...Object.keys(isMap(o["stringData"]) ? o["stringData"] : {}), ...Object.keys(isMap(o["binaryData"]) ? o["binaryData"] : {})];
      ctx.items.push({ file, line, class: "kubernetes", name: `${kind} ${name}`, detail: [...ns, ...[...new Set(keys)].sort(cmp).map((c) => `key ${c}`)] });
    } else {
      ctx.items.push({ file, line, class: "kubernetes", name: `${kind} ${name}`, detail: ns, ...(app(tags) ? { service: app(tags)! } : {}) });
    }
  }
}

// ---------- Helm ----------

function helm(file: string, ctx: Ctx) {
  const t = ctx.read(file);
  if (t === null) return;
  const chart = parse(t, YAML) as unknown;
  if (!isMap(chart)) return;
  const d = dir(file);
  const inDir = (r: string) => (d ? `${d}/${r}` : r);
  const name = text(chart["name"]) ?? (base(d) || "chart");
  const detail: string[] = [];
  if (text(chart["version"])) detail.push(`version ${text(chart["version"])}`);
  if (text(chart["appVersion"])) detail.push(`app ${text(chart["appVersion"])}`);
  for (const dep of list(chart["dependencies"])) if (isMap(dep)) detail.push(`depends on the chart ${String(dep["name"])}${dep["version"] ? ` ${String(dep["version"])}` : ""}${dep["repository"] ? ` (${cleanUrl(String(dep["repository"]))})` : ""}`);
  const routeList: NonNullable<RawInfra["paths"]> = [];
  const vt = ctx.files.has(inDir("values.yaml")) ? ctx.read(inDir("values.yaml")) : null;
  const v = vt ? (parse(vt, YAML) as unknown) : null;
  if (isMap(v)) {
    const img = isMap(v["image"]) ? v["image"] : null;
    if (img && text(img["repository"])) detail.push(`image ${text(img["repository"])}:${text(img["tag"]) || `(appVersion${text(chart["appVersion"]) ? ` ${text(chart["appVersion"])}` : ""})`}`);
    if (v["replicaCount"] !== undefined) detail.push(`replicas ${String(v["replicaCount"])}`);
    const svc = isMap(v["service"]) ? v["service"] : null;
    if (svc && (svc["port"] !== undefined || svc["type"])) detail.push(`service ${text(svc["type"]) ?? ""} port ${String(svc["port"] ?? "?")}${svc["targetPort"] !== undefined ? ` → ${String(svc["targetPort"])}` : ""}`.replace(/\s+/g, " "));
    const ing = isMap(v["ingress"]) ? v["ingress"] : null;
    if (ing && ing["enabled"] !== false) {
      for (const h of list(ing["hosts"])) {
        const host = isMap(h) ? text(h["host"]) : text(h);
        const paths = isMap(h) ? list(h["paths"]) : [];
        for (const p of paths.length ? paths : ["/"]) {
          const path = isMap(p) ? text(p["path"]) ?? "/" : text(p) ?? "/";
          detail.push(`ingress ${host ?? ""}${path}`);
          routeList.push({ path, prefix: !(isMap(p) && p["pathType"] === "Exact") });
        }
      }
    }
    const env = v["env"] ?? v["extraEnv"] ?? v["environment"];
    const vars = isMap(env) ? Object.keys(env) : list(env).flatMap((e) => (isMap(e) && text(e["name"]) ? [text(e["name"])!] : []));
    for (const n of [...new Set(vars)].sort(cmp)) detail.push(`variable ${n}`);
  }
  const others = [...ctx.files].filter((a) => dir(a) === d && /^values.+\.ya?ml$/i.test(base(a))).map(base).sort(cmp);
  if (others.length) detail.push(`other values: ${others.join(", ")}`);
  const templates = [...ctx.files].filter((a) => a.startsWith(inDir("templates/")) && /\.(ya?ml|tpl)$/i.test(a)).sort(cmp);
  for (const p of templates) {
    const pt = ctx.read(p);
    const kinds = pt ? [...new Set([...pt.matchAll(/^kind\s*:\s*([\w-]+)/gm)].map((m) => m[1]!))] : [];
    if (kinds.length) detail.push(`template ${p.slice(d ? d.length + 1 : 0)}: ${kinds.join(", ")}`);
  }
  // It is not rendered: what the `{{ }}` build (names, conditions, includes) is not known without `helm template`.
  detail.push("not rendered: names, conditions and includes ({{ }}) are not resolved; the values come from values.yaml");
  ctx.items.push({ file, line: keyLine(t, "name"), class: "helm", name: `chart ${name}`, detail, service: name, ...(routeList.length ? { paths: routeList } : {}) });
}

// ---------- Terraform ----------

const ATTRIBUTES = new Set(["name", "function_name", "handler", "runtime", "image", "image_uri", "package_type", "port", "container_port", "target_port", "route_key", "target", "desired_count", "memory_size", "timeout", "schedule_expression", "cluster", "family", "engine", "engine_version", "instance_class", "bucket", "location", "region", "source", "version"]);

/** Body of a block from its `{`, respecting strings. */
function body(t: string, opens: number): string {
  let level = 0, inChain = false;
  for (let i = opens; i < t.length; i++) {
    const c = t[i];
    if (inChain) {
      if (c === "\\") i++;
      else if (c === '"') inChain = false;
      continue;
    }
    if (c === '"') inChain = true;
    else if (c === "{") level++;
    else if (c === "}" && --level === 0) return t.slice(opens + 1, i);
  }
  return t.slice(opens + 1);
}

/** `key = value` attributes of the block's first level. */
function attributes(c: string): Array<[string, string]> {
  const out: Array<[string, string]> = [];
  let level = 0;
  for (const l of c.split("\n")) {
    const m = level === 0 ? /^\s*(\w+)\s*=\s*(.+?)\s*$/.exec(l) : null;
    if (m && !m[2]!.startsWith("<<")) out.push([m[1]!, m[2]!]);
    level += (l.match(/[{[(]/g) ?? []).length - (l.match(/[}\])]/g) ?? []).length;
  }
  return out;
}

function terraform(t0: string, file: string, ctx: Ctx) {
  // Comments out (keeping the lines) so commented blocks are not read.
  const t = t0.replace(/\/\*[\s\S]*?\*\//g, (m) => m.replace(/[^\n]/g, " ")).replace(/^[ \t]*(#|\/\/).*$/gm, "");
  const variables: string[] = [], outputs: string[] = [];
  let varLine = 0, salLine = 0;
  for (const m of t.matchAll(/^[ \t]*(resource|module|variable|output)\s+"([^"]+)"(?:\s+"([^"]+)")?\s*\{/gm)) {
    const [, block, a, b] = m;
    const line = t.slice(0, m.index).split("\n").length;
    const c = body(t, m.index! + m[0].length - 1);
    const attrs = attributes(c);
    if (block === "variable") {
      const type = attrs.find(([k]) => k === "type")?.[1];
      variables.push(`variable ${a}${type ? `: ${type}` : ""}`);
      varLine ||= line;
      continue;
    }
    if (block === "output") {
      outputs.push(`output ${a}`);
      salLine ||= line;
      continue;
    }
    const detail = attrs.filter(([k]) => ATTRIBUTES.has(k)).map(([k, v]) => `${k} ${short(withoutQuotes(v))}`);
    // Images and environment variables inside nested blocks (containers, `environment { variables = {…} }`).
    for (const im of c.matchAll(/^\s*image\s*=\s*"([^"]+)"/gm)) if (!detail.includes(`image ${im[1]}`)) detail.push(`image ${im[1]}`);
    const vars = new Set<string>();
    for (const vb of c.matchAll(/variables\s*=\s*\{([^}]*)\}/g)) for (const k of vb[1]!.matchAll(/^\s*"?([A-Za-z_]\w*)"?\s*=/gm)) vars.add(k[1]!);
    for (const eb of c.matchAll(/\benv\s*\{([^}]*)\}/g)) for (const k of eb[1]!.matchAll(/name\s*=\s*"([^"]+)"/g)) vars.add(k[1]!);
    for (const eb of c.matchAll(/environment\s*=\s*\[([\s\S]*?)\]/g)) for (const k of eb[1]!.matchAll(/name\s*=\s*"([^"]+)"/g)) vars.add(k[1]!);
    detail.push(...[...vars].sort(cmp).map((v) => `variable ${v}`));
    const literal = (k: string) => {
      const v = attrs.find(([x]) => x === k)?.[1];
      return v && /^"[^"$]*"$/.test(v) ? withoutQuotes(v) : null;
    };
    const routeList: NonNullable<RawInfra["paths"]> = [];
    const rk = literal("route_key");
    const mr = rk ? /^(\w+)\s+(\/\S*)$/.exec(rk) : null;
    if (mr) {
      const method = mr[1]!.toUpperCase();
      const ok = (METHODS as readonly string[]).includes(method);
      routeList.push(catchAll(mr[2]!) || !ok ? { ...(ok ? { method } : {}), path: prefixOf(mr[2]!), prefix: true } : { method, path: mr[2]!, prefix: false });
    }
    // The real name of the resource; if it has no literal one, its label, except generic ones (`this`, `main`).
    const tag = block === "module" ? a! : b!;
    const service = literal("name") ?? literal("function_name") ?? (/^(this|main|default|self|primary|all|principal)$/i.test(tag) ? undefined : tag);
    ctx.items.push({ file, line, class: "terraform", name: block === "module" ? `module ${a}` : `${a}.${b}`, detail, ...(service ? { service } : {}), ...(routeList.length ? { paths: routeList } : {}) });
  }
  if (variables.length) ctx.items.push({ file, line: varLine, class: "terraform", name: `variables of ${base(file)}`, detail: variables });
  if (outputs.length) ctx.items.push({ file, line: salLine, class: "terraform", name: `outputs of ${base(file)}`, detail: outputs });
}

// ---------- Entry ----------

export function cloud(repo: SourceRepo, alreadyRead: (a: string) => boolean): Cloud {
  const files = new Set(repo.files);
  const cache = new Map<string, string | null>();
  const read = (a: string) => {
    if (!cache.has(a)) {
      try {
        const t = readFileSync(join(repo.root, a), "utf8");
        // No cap of its own: the repo listing already skips (and reports) files that are too large (dec. 268).
        cache.set(a, t);
      } catch {
        cache.set(a, null);
      }
    }
    return cache.get(a)!;
  };
  const ctx: Ctx = { repo, files, read, items: [], endpoints: [], events: [] };
  // What belongs to a chart (templates and values) is read by the chart: they are not loose manifests.
  const charts = repo.files.filter(IS_CHART).map(dir);
  const ofChart = (a: string) => charts.some((d) => { const r = d ? a.slice(d.length + 1) : a; return (d === "" || a.startsWith(d + "/")) && (r.startsWith("templates/") || /^values.*\.ya?ml$/i.test(r) || r === "Chart.lock"); });
  for (const a of repo.files) {
    if (alreadyRead(a) || !IS_CLOUD(a) && !IS_CHART(a)) continue;
    try {
      if (IS_CHART(a)) helm(a, ctx);
      else if (IS_TF(a)) {
        const t = read(a);
        if (t !== null) terraform(t, a, ctx);
      } else if (IS_YAML(a) && !ofChart(a)) {
        const t = read(a);
        if (t === null) continue;
        if (IS_SERVERLESS(a)) serverless(t, a, ctx);
        else if (/^Resources\s*:/m.test(t) && /AWS::Serverless::Function|AWS::Lambda::Function/.test(t)) sam(t, a, ctx);
        else if (/^apiVersion\s*:/m.test(t) && /^kind\s*:/m.test(t)) kubernetes(t, a, ctx);
      }
    } catch {
      // Un archivo con formato inesperado no aporta; el resto sigue.
    }
  }
  return { infra: ctx.items.map((i) => ({ ...i, package: packageOf(repo, i.file) })), endpoints: ctx.endpoints, events: ctx.events };
}
