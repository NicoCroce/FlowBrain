import { readFileSync } from "node:fs";
import { join } from "node:path";
import { parse } from "yaml";
import { cmp, cleanUrl } from "@flowbrain/core";
import { emptyExtraction, packageOf, type Extraction, type RawInfra, type Parser, type SourceRepo } from "./types.js";
import { base, short, isMap, keyLine, lineOf, list } from "./infra-common.js";
import { IS_CLOUD, cloud } from "./infra-cloud.js";

/**
 * Infrastructure declared in the repo, independent of the code's language: images (Dockerfile), compose services, CI
 * pipelines (Bitbucket, GitHub Actions, GitLab), example environment variables and proxy routes (nginx). Of the
 * variables files only the example ones are read and only the names: never a real `.env` or a value. Kubernetes, Helm,
 * Terraform and serverless are read by `infra-cloud`.
 */

const IS_DOCKERFILE = (a: string) => /^Dockerfile(\..+)?$|\.dockerfile$/i.test(base(a));
const IS_COMPOSE = (a: string) => /^(docker-)?compose(\.[\w-]+)?\.ya?ml$/i.test(base(a));
const IS_ENV_EXAMPLE = (a: string) => /^\.?env[.-](example|sample|dist|template|defaults)$|^\.env\.[\w-]+\.(example|sample|dist|template)$|^(example|sample)\.env$/i.test(base(a));
const IS_BITBUCKET = (a: string) => base(a) === "bitbucket-pipelines.yml";
const IS_GITHUB = (a: string) => /(^|\/)\.github\/workflows\/[^/]+\.ya?ml$/.test(a);
const IS_GITLAB = (a: string) => base(a) === ".gitlab-ci.yml";
const IS_PROXY = (a: string) => /\.conf(\.template)?$/i.test(base(a));
const candidate = (a: string) => IS_DOCKERFILE(a) || IS_COMPOSE(a) || IS_ENV_EXAMPLE(a) || IS_BITBUCKET(a) || IS_GITHUB(a) || IS_GITLAB(a) || IS_PROXY(a);


function dockerfile(text: string): Array<Omit<RawInfra, "package" | "file">> {
  const lines = text.replace(/\\\n/g, " ").split("\n");
  const stages: string[] = [], detail: string[] = [];
  let final = "", finalLine = 1;
  // `ARG IMAGE=node:22` + `FROM ${IMAGE}` and `FROM previous-stage`: they resolve to the real image.
  const args = new Map<string, string>(), ofStage = new Map<string, string>();
  text.split("\n").forEach((l, i) => {
    const a = /^\s*ARG\s+(\w+)=(\S+)/i.exec(l);
    if (a) args.set(a[1]!, a[2]!.replace(/^["']|["']$/g, ""));
    const m = /^\s*FROM\s+(?:--platform=\S+\s+)?(\S+)(?:\s+AS\s+(\S+))?/i.exec(l);
    if (!m) return;
    const withArgs = m[1]!.replace(/\$\{?(\w+)\}?/g, (whole, n: string) => args.get(n) ?? whole);
    const image = ofStage.get(withArgs) ?? withArgs;
    if (m[2]) ofStage.set(m[2], image);
    stages.push(m[2] ? `stage ${m[2]}: ${image}` : `base ${image}`);
    final = image;
    finalLine = i + 1;
  });
  if (!final) return [];
  for (const l of lines) {
    const e = /^\s*EXPOSE\s+(.+)$/i.exec(l);
    if (e) for (const p of e[1]!.trim().split(/\s+/)) detail.push(`port ${p}`);
    const c = /^\s*(CMD|ENTRYPOINT)\s+(.+)$/i.exec(l);
    if (c) detail.push(`${c[1]!.toLowerCase() === "cmd" ? "command" : "entrypoint"} ${short(c[2]!)}`);
    const w = /^\s*WORKDIR\s+(\S+)/i.exec(l);
    if (w) detail.push(`directory ${w[1]}`);
  }
  return [{ class: "image", name: final, line: finalLine, detail: [...stages, ...new Set(detail)] }];
}

function compose(text: string): Array<Omit<RawInfra, "package" | "file">> {
  const doc = parse(text, { merge: true }) as unknown;
  const services = isMap(doc) && isMap(doc["services"]) ? doc["services"] : {};
  return Object.entries(services).flatMap(([name, s]) => {
    if (!isMap(s)) return [];
    const detail: string[] = [];
    if (typeof s["image"] === "string") detail.push(`image ${s["image"]}`);
    const build = s["build"];
    if (typeof build === "string") detail.push(`builds ${build}`);
    else if (isMap(build)) detail.push(`builds ${String(build["context"] ?? ".")}${build["dockerfile"] ? ` (${String(build["dockerfile"])})` : ""}`);
    for (const p of list(s["ports"])) detail.push(`port ${isMap(p) ? `${String(p["published"] ?? "")}:${String(p["target"] ?? "")}` : String(p)}`);
    const dep = s["depends_on"];
    const dependsOn = (isMap(dep) ? Object.keys(dep) : list(dep).map(String)).sort(cmp);
    for (const d of dependsOn) detail.push(`depends on ${d}`);
    const env = s["environment"];
    const vars = isMap(env) ? Object.keys(env) : list(env).map((v) => String(v).split("=")[0]!);
    for (const v of vars.sort(cmp)) detail.push(`variable ${v}`);
    for (const f of list(s["env_file"])) detail.push(`variables file ${isMap(f) ? String(f["path"]) : String(f)}`);
    return [{ class: "service", name, line: keyLine(text, name), detail, ...(dependsOn.length ? { dependsOn } : {}) }];
  });
}

/** Name and commands of a CI step, in any of the three formats. */
function steps(v: unknown): string[] {
  const out: string[] = [];
  const visit = (x: unknown) => {
    if (Array.isArray(x)) return x.forEach(visit);
    if (!isMap(x)) return;
    const step = isMap(x["step"]) ? x["step"] : x;
    if (isMap(x["parallel"]) || Array.isArray(x["parallel"])) visit(isMap(x["parallel"]) ? x["parallel"]["steps"] : x["parallel"]);
    if (typeof step["name"] === "string") out.push(`step ${step["name"]}`);
    if (typeof step["uses"] === "string") out.push(`uses ${step["uses"]}`);
    if (typeof step["deployment"] === "string") out.push(`deploys to ${step["deployment"]}`);
    for (const s of list(step["script"] ?? step["run"])) if (typeof s === "string") for (const l of s.split("\n")) if (l.trim()) out.push(`runs ${short(l)}`);
  };
  visit(v);
  return out;
}

function bitbucket(text: string): Array<Omit<RawInfra, "package" | "file">> {
  const doc = parse(text, { merge: true }) as unknown;
  const p = isMap(doc) && isMap(doc["pipelines"]) ? doc["pipelines"] : {};
  const out: Array<Omit<RawInfra, "package" | "file">> = [];
  for (const [trigger, v] of Object.entries(p)) {
    if (Array.isArray(v)) out.push({ class: "pipeline", name: trigger, line: keyLine(text, trigger), detail: steps(v) });
    else if (isMap(v)) for (const [pattern, w] of Object.entries(v)) out.push({ class: "pipeline", name: `${trigger} ${pattern}`, line: keyLine(text, pattern), detail: steps(w) });
  }
  return out;
}

function github(text: string): Array<Omit<RawInfra, "package" | "file">> {
  const doc = parse(text, { merge: true }) as unknown;
  if (!isMap(doc) || !isMap(doc["jobs"])) return [];
  // YAML 1.1 reads the key `on` as a boolean: it is accepted both ways.
  const on = doc["on"] ?? doc["true"];
  const when = typeof on === "string" ? [on] : Array.isArray(on) ? on.map(String) : isMap(on) ? Object.keys(on) : [];
  const flow = typeof doc["name"] === "string" ? doc["name"] : "";
  return Object.entries(doc["jobs"]).flatMap(([job, j]) =>
    isMap(j) ? [{ class: "pipeline" as const, name: flow ? `${flow}: ${job}` : job, line: keyLine(text, job), detail: [...(when.length ? [`when ${when.join(", ")}`] : []), ...(typeof j["environment"] === "string" ? [`deploys to ${j["environment"]}`] : []), ...steps(j["steps"])] }] : [],
  );
}

function gitlab(text: string): Array<Omit<RawInfra, "package" | "file">> {
  const doc = parse(text, { merge: true }) as unknown;
  if (!isMap(doc)) return [];
  return Object.entries(doc).flatMap(([job, j]) =>
    isMap(j) && j["script"] !== undefined && !job.startsWith(".")
      ? [{ class: "pipeline" as const, name: job, line: keyLine(text, job), detail: [...(typeof j["stage"] === "string" ? [`stage ${j["stage"]}`] : []), ...(isMap(j["environment"]) && j["environment"]["name"] ? [`deploys to ${String(j["environment"]["name"])}`] : typeof j["environment"] === "string" ? [`deploys to ${j["environment"]}`] : []), ...steps(j)] }]
      : [],
  );
}

function variables(text: string, file: string): Array<Omit<RawInfra, "package" | "file">> {
  const names = [...new Set([...text.matchAll(/^\s*(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=/gm)].map((m) => m[1]!))].sort(cmp);
  return names.length ? [{ class: "variables", name: base(file), line: 1, detail: names }] : [];
}

function proxy(text: string): Array<Omit<RawInfra, "package" | "file">> {
  if (!/\bproxy_pass\b|\bserver\s*\{/.test(text)) return [];
  const out: Array<Omit<RawInfra, "package" | "file">> = [];
  const lines = text.split("\n");
  const listens = [...new Set([...text.matchAll(/^\s*listen\s+([^;]+);/gm)].map((m) => m[1]!.trim()))];
  const names = [...new Set([...text.matchAll(/^\s*server_name\s+([^;]+);/gm)].flatMap((m) => m[1]!.trim().split(/\s+/)))];
  let current: { name: string; line: number; level: number; detail: string[] } | null = null;
  let level = 0;
  lines.forEach((l, i) => {
    const loc = /^\s*location\s+(?:[=~^*]+\s+)?(\S+)\s*\{/.exec(l);
    if (loc && !current) current = { name: loc[1]!, line: i + 1, level, detail: [] };
    const pp = /^\s*proxy_pass\s+([^;]+);/.exec(l);
    // Without `user:password@` or query string (`cleanUrl`): the target is scheme, host and path.
    if (pp && current) current.detail.push(`→ ${cleanUrl(pp[1]!.trim())}`);
    const root = /^\s*(root|alias)\s+([^;]+);/.exec(l);
    if (root && current) current.detail.push(`files of ${root[2]!.trim()}`);
    level += (l.match(/\{/g) ?? []).length - (l.match(/\}/g) ?? []).length;
    if (current && level <= current.level) {
      if (current.detail.length) out.push({ class: "proxy", name: current.name, line: current.line, detail: current.detail });
      current = null;
    }
  });
  if (listens.length || names.length) out.unshift({ class: "proxy", name: "server", line: lineOf(text, /\bserver\s*\{/), detail: [...listens.map((e) => `listens on ${e}`), ...names.map((n) => `name ${n}`)] });
  return out;
}

export const infraParser: Parser = {
  name: "infra-parser",
  detect: (repo) => repo.files.some((a) => candidate(a) || IS_CLOUD(a)),
  extract(repo: SourceRepo): Extraction {
    const out = emptyExtraction("infra-parser");
    const infra: RawInfra[] = [];
    for (const file of repo.files.filter(candidate)) {
      let text: string;
      try {
        text = readFileSync(join(repo.root, file), "utf8");
      } catch {
        continue;
      }
      let items: Array<Omit<RawInfra, "package" | "file">> = [];
      try {
        if (IS_DOCKERFILE(file)) items = dockerfile(text);
        else if (IS_COMPOSE(file)) items = compose(text);
        else if (IS_BITBUCKET(file)) items = bitbucket(text);
        else if (IS_GITHUB(file)) items = github(text);
        else if (IS_GITLAB(file)) items = gitlab(text);
        else if (IS_ENV_EXAMPLE(file)) items = variables(text, file);
        else if (IS_PROXY(file)) items = proxy(text);
      } catch {
        // Invalid YAML or an unexpected format: that file contributes nothing, the rest continues.
        continue;
      }
      // Only the pipelines are trimmed (they may have hundreds of commands); the variables all go, to be searchable.
      for (const it of items) infra.push({ ...it, detail: it.detail, package: packageOf(repo, file), file });
    }
    // Kubernetes, Helm, Terraform and serverless: the http events of a function are endpoints; its queues, events.
    const n = cloud(repo, candidate);
    infra.push(...n.infra);
    out.endpoints = n.endpoints;
    if (n.events.length) out.events = n.events;
    out.infra = infra.sort((a, b) => cmp(a.file, b.file) || a.line - b.line || cmp(a.name, b.name));
    return out;
  },
};
