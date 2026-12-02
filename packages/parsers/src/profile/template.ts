/**
 * Wildcards and templates of the profile (dec. 285). They are the profile's only "language" and execute nothing:
 * - A wildcard compares a text: `*` anything (in paths, not crossing `/`), `**` anything (also `/`), `?` one character,
 *   `a|b` alternatives. `src/**\/*.ts`, `*.dispatch|*.send`, `Get*`.
 * - A template builds a text from what the rule found: `{a0}`, `{a.prefix}`, `{name|no_suffix:Mapping|uppercase}`. If a
 *   variable does not exist, the template gives nothing (`null`), unless an `if_empty:x` filter sets a value.
 */

const cacheRe = new Map<string, RegExp>();

/** Does `text` match the wildcard? `path: true` makes `*` not cross `/`. */
export function matches(pattern: string, text: string, path = false): boolean {
  const k = `${path ? "r" : "n"}\u0000${pattern}`;
  let re = cacheRe.get(k);
  if (!re) {
    const alts = pattern.split("|").map((p) => {
      let s = "";
      for (let i = 0; i < p.length; i++) {
        const c = p[i]!;
        if (c === "*" && p[i + 1] === "*") {
          // `**/` also means zero folders.
          if (p[i + 2] === "/") {
            s += "(?:.*/)?";
            i += 2;
          } else {
            s += ".*";
            i++;
          }
        } else if (c === "*") s += path ? "[^/]*" : ".*";
        else if (c === "?") s += path ? "[^/]" : ".";
        else s += c.replace(/[.+^${}()[\]\\]/g, "\\$&");
      }
      return s;
    });
    re = new RegExp(`^(?:${alts.join("|")})$`);
    cacheRe.set(k, re);
  }
  return re.test(text);
}

/** Some wildcard in the list matches (an empty or absent list requires nothing). */
export const matchesAny = (patterns: string | string[] | undefined, text: string, path = false) =>
  patterns === undefined || (Array.isArray(patterns) ? patterns : [patterns]).some((p) => matches(p, text, path));

const snake = (s: string) => s.replace(/([a-z0-9])([A-Z])/g, "$1_$2").replace(/[-\s]+/g, "_").toLowerCase();
const words = (s: string) => snake(s).split("_").filter(Boolean);
/** English plural, the common ORM rule (`category` → `categories`, `box` → `boxes`). */
export function plural(s: string): string {
  if (/[^aeiou]y$/i.test(s)) return s.slice(0, -1) + "ies";
  if (/(s|x|z|ch|sh)$/i.test(s)) return s + "es";
  return s + "s";
}
export function singular(s: string): string {
  if (/ies$/i.test(s)) return s.slice(0, -3) + "y";
  if (/(s|x|z|ch|sh)es$/i.test(s)) return s.slice(0, -2);
  if (/s$/i.test(s) && !/ss$/i.test(s)) return s.slice(0, -1);
  return s;
}

/** A template's filters, by name. `arg` is what goes after `:`. */
export const FILTERS: Record<string, (v: string, arg: string, vars: (n: string) => string | null) => string | null> = {
  uppercase: (v) => v.toUpperCase(),
  lowercase: (v) => v.toLowerCase(),
  no_suffix: (v, a) => (a && v.endsWith(a) ? v.slice(0, -a.length) : v),
  no_prefix: (v, a) => (a && v.startsWith(a) ? v.slice(a.length) : v),
  snake: (v) => snake(v),
  kebab: (v) => snake(v).replace(/_/g, "-"),
  pascal: (v) => words(v).map((p) => p[0]!.toUpperCase() + p.slice(1)).join(""),
  camel: (v) => words(v).map((p, i) => (i ? p[0]!.toUpperCase() + p.slice(1) : p)).join(""),
  plural: (v) => plural(v),
  singular: (v) => singular(v),
  /** Last segment of a qualified name (`a.b.C`, `A::B`, `A\B`, `RequestMethod.GET`). */
  last: (v) => v.split(/\.|::|\\|#|\//).filter(Boolean).pop() ?? v,
  first: (v) => v.split(/\.|::|\\|#/).filter(Boolean)[0] ?? v,
  /** The first quoted text of a written list (`["POST", "PUT"]` → `POST`); if there are no quotes, the value. */
  first_in_list: (v) => /["']([^"']*)["']/.exec(v)?.[1] ?? v.replace(/^[[({]\s*|\s*[\])}]$/g, ""),
  /** Strips quotes and colons from a Ruby symbol (`:emails` → `emails`). */
  symbol: (v) => v.replace(/^:/, "").replace(/^["']|["']$/g, ""),
  /** The method of a Go 1.22 `net/http` pattern (`"GET /users/{id}"` → `GET`); without a method, `null` (dec. 296). */
  pattern_method: (v) => /^["'`]?([A-Z]+)\s+\//.exec(v)?.[1] ?? null,
  /** The path of a `net/http` pattern (`"GET /users/{id}"` → `/users/{id}`, `"/x"` → `/x`). */
  pattern_path: (v) => v.replace(/^["'`]|["'`]$/g, "").replace(/^[A-Z]+\s+/, ""),
  if_empty: (v, a, vars) => (v ? v : a.startsWith("$") ? vars(a.slice(1)) : a),
  /** `replace:A:B`: changes `A` to `B` (`B` may be `$variable`). */
  replace: (v, a, vars) => {
    const i = a.indexOf(":");
    if (i < 0) return v;
    const before = a.slice(0, i);
    const after = a.slice(i + 1);
    const value = after.startsWith("$") ? vars(after.slice(1)) : after;
    return value === null ? v : v.split(before).join(value);
  },
};

/** The valid filters, to validate the profile. */
export const FILTER_NAMES = Object.keys(FILTERS);

/** Variables and filters a template uses (to validate). */
export function templateParts(p: string): Array<{ variable: string; filters: string[] }> {
  return [...p.matchAll(/\{([^{}]+)\}/g)].map((m) => {
    const [variable, ...filterNames] = m[1]!.split("|").map((x) => x.trim());
    return { variable: variable!, filters: filterNames.map((f) => f.split(":")[0]!) };
  });
}

/**
 * Evaluates a template with the variables of a match. `null` if some variable is missing (and no `if_empty` fills it):
 * the rule does not apply to that match and that is counted.
 */
export function evaluate(p: string, vars: (n: string) => string | null): string | null {
  let missing = false;
  const out = p.replace(/\{([^{}]+)\}/g, (_, body: string) => {
    const [variable, ...filterNames] = body.split("|").map((x) => x.trim());
    let v: string | null = vars(variable!);
    for (const f of filterNames) {
      const i = f.indexOf(":");
      const name = i < 0 ? f : f.slice(0, i);
      const arg = i < 0 ? "" : f.slice(i + 1);
      const fn = FILTERS[name];
      if (!fn) continue;
      if (v === null && name !== "if_empty") continue;
      v = fn(v ?? "", arg, vars);
    }
    if (v === null) missing = true;
    return v ?? "";
  });
  return missing ? null : out;
}

/** The first of several templates that gives a non-empty value (or `""` if some gives empty and none gives more). */
export function first(ps: string | string[] | undefined, vars: (n: string) => string | null): string | null {
  if (ps === undefined) return null;
  let empty: string | null = null;
  for (const p of Array.isArray(ps) ? ps : [ps]) {
    const v = evaluate(p, vars);
    if (v) return v;
    if (v === "") empty = "";
  }
  return empty;
}
