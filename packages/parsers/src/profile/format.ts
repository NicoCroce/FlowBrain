import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { parse as parseYaml } from "yaml";
import { z } from "zod";
import { WRAPPER_ROLES, WRAPPER_SCOPES, normalizeEol } from "@flowbrain/core";
import { FILTER_NAMES, templateParts } from "./template.js";
import { TestEngineSchema } from "./tests.js";

/**
 * The project profile (dec. 285): declarative rules over the syntactic base that say what the syntax does not say and
 * is specific to each repo (what each piece is and in which layer it is, what declares an endpoint, what an entry point
 * is, how a dispatch is joined to its target, which call is a data access, what a guard is). A model (or a person)
 * writes it once, after studying the repo; it lives in `<brain>/profiles/<repo>.yaml`, is versioned and is read in a
 * diff. It is not a program: FlowBrain applies it, counts each rule's matches and checks on every run whether it went
 * stale.
 */

export const PROFILES_FOLDER = "profiles";
export const PROFILE_REPORT_PATH = (repo: string) => `_build/profile/${repo}.json`;
export const PROFILE_VERSION = 1;

const wildcards = z.union([z.string().min(1), z.array(z.string().min(1)).min(1)]);
const templates = z.union([z.string(), z.array(z.string()).min(1)]);

/** Which pieces it applies to: all conditions together. A piece is a file, a class, a method or a function. */
export const SelectorSchema = z
  .object({
    /** Wildcard on the file path (`src/**\/controllers/**`). */
    path: wildcards.optional(),
    /** Wildcard on the symbol name (`*UseCase.execute`, `execute_use_case`). */
    symbol: wildcards.optional(),
    /** Wildcard on the class (the method's, or the class itself). */
    class: wildcards.optional(),
    /** Wildcard on an annotation, decorator or attribute of the piece or its class (`Injectable`, `app.get`). */
    annotation: wildcards.optional(),
    /** Wildcard on a base of the class (what it extends or implements: `Model`, `*Repository`). */
    inherits: wildcards.optional(),
    type: z.enum(["class", "interface", "method", "function"]).optional(),
  })
  .strict()
  .refine((s) => Object.keys(s).length > 0, "a selector needs at least one condition");
export type Selector = z.infer<typeof SelectorSchema>;

export const PROFILE_LAYERS = ["entry", "logic", "domain", "data", "interface", "no_layer"] as const;

const LayerRule = z
  .object({
    layer: z.enum(PROFILE_LAYERS),
    where: SelectorSchema,
    /** Why (for whoever reads the diff). */
    note: z.string().optional(),
  })
  .strict();

const common = {
  /** Unique in the profile: this is how it is named in the report, in the MCP and in the origin of each datum. */
  id: z.string().regex(/^[a-z0-9][a-z0-9_-]*$/, "id: lowercase letters, digits, - and _"),
  note: z.string().optional(),
  /** Restricts the matches to pieces of this selector (the method or function where the call or annotation is). */
  in: SelectorSchema.optional(),
  /** Extra conditions on the match values: `{ "{a0}": "/*" }` (the first argument starts with `/`). */
  when: z.record(z.string(), z.string()).optional(),
};
/** Where to look: an annotation of the symbol (or its class) or a call (`receiver.name`). */
const searchRoot = {
  annotation: wildcards.optional(),
  call: wildcards.optional(),
};

const EndpointRule = z
  .object({
    ...common,
    ...searchRoot,
    type: z.literal("endpoint"),
    /** HTTP method: fixed (`GET`) or template (`{name|no_suffix:Mapping|uppercase}`). */
    verb: z.string().min(1),
    /** Path (or alternative paths: the first that gives a value). */
    path: templates,
    /** Prefix: the class's (`{class@RequestMapping.a0}`), the router's (`{origin.a.prefix}`) or a fixed one. */
    prefix: templates.optional(),
    /** Grouping calls (`*.Route|*.Group`): their first argument is prepended to the paths declared inside. */
    group: wildcards.optional(),
    /** Only with `call`: which argument names the handler (`{a-1}`, `{a.to}`). */
    handler: templates.optional(),
  })
  .strict();

const EntryRule = z
  .object({
    ...common,
    ...searchRoot,
    type: z.literal("entry"),
    entry: z.enum(["QUEUE", "EVENT", "COMMAND", "CRON"]),
    /** The queue, the event, the command or the task name. */
    name: templates,
    handler: templates.optional(),
    /** CRON: when it runs. */
    schedule: templates.optional(),
  })
  .strict();

const DispatchRule = z
  .object({
    ...common,
    type: z.literal("dispatch"),
    call: wildcards,
    /** The message (a class): `{a0}` takes that of `new X(...)`, of `X(...)` or of the variable's declared type. */
    message: templates.optional(),
    /** Where it goes: `Class.method` (`{message|no_suffix:Command}Handler.handle`). */
    target: templates,
  })
  .strict();

const InjectionRule = z
  .object({
    ...common,
    type: z.literal("injection"),
    /** Call that registers a class in the container (`asClass`, `container.register`). */
    registry: wildcards.optional(),
    /** The name it is registered under: by default, what the call is assigned to (`{assigned}`). */
    key: templates.optional(),
    /** Which class: by default, the first argument (`{a0}`). */
    class: templates.optional(),
    /** Or an explicit table: field or parameter name → class. */
    map: z.record(z.string(), z.string()).optional(),
  })
  .strict()
  .refine((r) => r.registry || r.map, "injection needs `registry` or `map`");

const AccessRule = z
  .object({
    ...common,
    type: z.literal("access"),
    call: wildcards,
    /** The table: fixed or template (`{receiver|last|no_suffix:Repository|snake|plural}`, `{a0}`, `{sql_table}`). */
    table: templates.optional(),
    /**
     * Where the SQL is (`["{a0}", "{a1}"]`: the first that looks like SQL). Decides whether it reads or writes
     * (`INSERT`, `UPDATE`, `DELETE`… write) and gives `{sql_table}`, the table of its `FROM`/`INTO`/`UPDATE`/`JOIN`;
     * without `table`, it is that one. ¶
     */
    sql: templates.optional(),
    /** Call names that write (`save|insert*|update*|delete*`); the rest reads. */
    writes: wildcards.optional(),
    /** If given, only these names read; those that are neither `writes` nor `reads` are not accesses. */
    reads: wildcards.optional(),
  })
  .strict()
  .refine((r) => r.table !== undefined || r.sql !== undefined, "access needs `table` or `sql`");

const WrapperRule = z
  .object({
    ...common,
    type: z.literal("wrapper"),
    /** Annotation of the handler (scope `path`) or of its class (scope `class`) that wraps the endpoint. */
    annotation: wildcards.optional(),
    role: z.enum(WRAPPER_ROLES).optional(),
    name: templates.optional(),
    /** Removes from the wrapper the pieces with this name (what the text took for middleware and is not). */
    remove: wildcards.optional(),
  })
  .strict()
  .refine((r) => (r.annotation && r.role) || r.remove, "wrapper needs `annotation` and `role`, or `remove`");

const BY_TYPE = { endpoint: EndpointRule, entry: EntryRule, dispatch: DispatchRule, injection: InjectionRule, access: AccessRule, wrapper: WrapperRule } as const;
export const RULE_TYPES = Object.keys(BY_TYPE) as Array<keyof typeof BY_TYPE>;
export const RuleSchema = z.union([EndpointRule, EntryRule, DispatchRule, InjectionRule, AccessRule, WrapperRule]);
export type Rule = z.infer<typeof RuleSchema>;
export type RuleOf<T extends Rule["type"]> = Extract<Rule, { type: T }>;

export const ProfileSchema = z
  .object({
    version: z.literal(PROFILE_VERSION),
    /**
     * What whoever wrote it saw, to know on each run whether it went stale: the commit, the dependencies the profile
     * already covers, how many code files there were and what fraction it covered. ¶
     */
    study: z
      .object({
        commit: z.string().optional(),
        date: z.string().optional(),
        dependencies: z.array(z.string()).optional(),
        files: z.number().int().nonnegative().optional(),
        coverage: z.number().min(0).max(1).optional(),
      })
      .strict()
      .optional(),
    layers: z.array(LayerRule).optional(),
    // Each rule is validated with the schema of its `type` (see `validateProfile`): so the error says what is missing
    // in that rule.
    rules: z.array(z.unknown()).optional(),
    /** How its tests run, one per engine (dec. 343): see `tests.ts`. `[]`: it was studied and the repo has no tests. */
    tests: z.array(TestEngineSchema).optional(),
  })
  .strict();
export type Profile = Omit<z.infer<typeof ProfileSchema>, "rules"> & { rules?: Rule[] };

/** Variables a template may use (those not starting with these roots are a profile error). */
const ROOTS = /^(a-?\d+|a\d+\.[\w.$-]+|a\.[\w$-]+|name|annotation|receiver|receiver_class|receiver_member|assigned|symbol|method|class|file|message|controller|sql_table|origin\.[\w.$-]+|class@[^.]+\.[\w.$-]+)$/;

/** Profile errors the schema does not see: repeated ids, unknown variables or filters in the templates. */
function templatesErrors(p: Profile): string[] {
  const out: string[] = [];
  const ids = new Set<string>();
  for (const [i, e] of (p.tests ?? []).entries()) if (p.tests!.findIndex((x) => x.id === e.id) !== i) out.push(`tests.${e.id}: duplicated id`);
  for (const r of p.rules ?? []) {
    if (ids.has(r.id)) out.push(`rules.${r.id}: duplicated id`);
    ids.add(r.id);
    const texts: string[] = [];
    for (const v of Object.values(r)) {
      if (typeof v === "string") texts.push(v);
      else if (Array.isArray(v)) texts.push(...v.filter((x): x is string => typeof x === "string"));
    }
    if ("when" in r && r.when) texts.push(...Object.keys(r.when));
    for (const t of texts) {
      for (const { variable, filters: filterList } of templateParts(t)) {
        if (!ROOTS.test(variable)) out.push(`rules.${r.id}: unknown variable {${variable}}`);
        for (const f of filterList) if (!FILTER_NAMES.includes(f)) out.push(`rules.${r.id}: unknown filter "${f}" in {${variable}|…}`);
      }
    }
    if ((r.type === "endpoint" || r.type === "entry") && !r.annotation && !r.call) out.push(`rules.${r.id}: needs \`annotation\` or \`call\``);
    if ((r.type === "endpoint" || r.type === "entry") && r.annotation && r.call) out.push(`rules.${r.id}: use \`annotation\` or \`call\`, not both`);
  }
  return out;
}

export interface ReadProfile {
  /** Path relative to the brain (`profiles/repo-x.yaml`). */
  path: string;
  profile: Profile | null;
  /** What could not be read or does not meet the format: the profile is not applied entirely if there are errors. */
  errors: string[];
}

/**
 * Profiles written before the English rename used `en:` for the selector of the rule's scope; it is now `in:`. The old key
 * is still read (when `in` is not there), so existing `profiles/*.yaml` keep working.
 */
function migrateLegacyRuleKeys(rule: unknown): unknown {
  if (!rule || typeof rule !== "object" || Array.isArray(rule)) return rule;
  const r = rule as Record<string, unknown>;
  if (!("en" in r)) return rule;
  const { en, ...rest } = r;
  return "in" in rest ? rest : { ...rest, in: en };
}

/** Validates an already parsed profile. */
export function validateProfile(data: unknown): { profile: Profile | null; errors: string[] } {
  const r = ProfileSchema.safeParse(data);
  if (!r.success) return { profile: null, errors: r.error.issues.map((i) => `${i.path.join(".") || "(root)"}: ${i.message}`) };
  const errors: string[] = [];
  const rules: Rule[] = [];
  (r.data.rules ?? []).forEach((x, i) => {
    const type = (x as { type?: unknown } | null)?.type;
    const id = (x as { id?: unknown } | null)?.id;
    const where = `rules[${i}]${typeof id === "string" ? ` (${id})` : ""}`;
    const schema = typeof type === "string" ? BY_TYPE[type as keyof typeof BY_TYPE] : undefined;
    if (!schema) {
      errors.push(`${where}: type must be one of ${RULE_TYPES.join(", ")}`);
      return;
    }
    const rr = schema.safeParse(migrateLegacyRuleKeys(x));
    if (rr.success) rules.push(rr.data as Rule);
    else for (const is of rr.error.issues) errors.push(`${where}.${is.path.join(".") || type}: ${is.message}`);
  });
  const profile: Profile = { ...r.data, rules };
  errors.push(...templatesErrors(profile));
  return { profile: errors.length ? null : profile, errors };
}

/** Reads `<brain>/profiles/<repo>.yaml` (or `.yml`). `null` if the repo has no profile. */
export async function readProfile(brainRoot: string, repo: string): Promise<ReadProfile | null> {
  for (const ext of ["yaml", "yml"]) {
    const path = `${PROFILES_FOLDER}/${repo}.${ext}`;
    let text: string;
    try {
      text = normalizeEol(await readFile(join(brainRoot, path), "utf8"));
    } catch {
      continue;
    }
    let data: unknown;
    try {
      data = parseYaml(text);
    } catch (e) {
      return { path, profile: null, errors: [`invalid YAML: ${(e as Error).message.split("\n")[0]}`] };
    }
    return { path, ...validateProfile(data) };
  }
  return null;
}

export { WRAPPER_SCOPES };

/** Validates a profile's YAML text (for `flowbrain profile check`). */
export function validateProfileText(text: string): { profile: Profile | null; errors: string[] } {
  let data: unknown;
  try {
    data = parseYaml(text);
  } catch (e) {
    return { profile: null, errors: [`invalid YAML: ${(e as Error).message.split("\n")[0]}`] };
  }
  return validateProfile(data);
}
