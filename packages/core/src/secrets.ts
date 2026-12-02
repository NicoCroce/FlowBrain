/**
 * Secrets the code may leave in the index or in the viewer: credentials inside a URL, tokens in the query string and
 * obvious literals (AWS, GitHub, OpenAI/Stripe, Slack keys, JWT, private keys). FlowBrain never writes them in the clear:
 * URLs are stored clean (`cleanUrl`) and, before writing each index JSON and the viewer page, whatever remains is masked
 * (`maskSecrets`) with a notice saying how many and of what kind, never the value.
 * The patterns are conservative on purpose: masking legitimate code (a hash, a UUID, a CSS class) breaks the index; a
 * doubtful case that slips through is preferable to that. Each pattern requires a known prefix or an unmistakable shape.
 */

export type SecretType =
  | "credentials_in_url"
  | "connection_string"
  | "token_in_url"
  | "aws_key"
  | "token_github"
  | "api_key"
  | "stripe_key"
  | "token_slack"
  | "jwt"
  | "private_key";

export interface SecretFinding {
  type: SecretType;
  /** The first 4 characters and "…": enough to recognize it, not to use it. */
  sample: string;
  /** Position (index in the text) where it starts. */
  position: number;
  /** Length of the masked span (internal: `maskSecrets` uses it). */
  long: number;
}

/** A value that is a template or a placeholder (`${x}`, `{x}`, `<x>`, `%s`, `:x`), not a written secret. */
const isTemplate = (s: string) => /[$<>{}%]|^:/.test(s);

/** Has lowercase, uppercase and digits: the shape of a generated key, not of a name. */
const mixed = (s: string) => /[a-z]/.test(s) && /[A-Z]/.test(s) && /\d/.test(s);

interface Pattern {
  type: SecretType | ((m: RegExpExecArray) => SecretType);
  re: RegExp;
  /** Group with the span to mask (by default, the whole match). */
  group?: number;
  /** Discards a match that is not a secret. */
  valid?: (m: RegExpExecArray) => boolean;
}

const PATTERNS: Pattern[] = [
  // PEM private key, with its footer or, if absent (truncated text), with the base64 body that follows it.
  { type: "private_key", re: /-----BEGIN (?:[A-Z0-9]+ )*PRIVATE KEY-----(?:[\s\S]*?-----END (?:[A-Z0-9]+ )*PRIVATE KEY-----|(?:[A-Za-z0-9+/=\s]|\\[nr])*)/g },
  // `scheme://user:password@host`: only `user:password` is masked. With `http(s)` it is a URL with credentials; with another
  // scheme (`postgres`, `mongodb+srv`, `redis`, `amqp`…), a connection string. The slash may come escaped (`:\/\/`).
  {
    type: (m) => (/^https?$/i.test(m[1]!) ? "credentials_in_url" : "connection_string"),
    re: /\b([a-z][a-z0-9+.-]{1,20}):\\?\/\\?\/([^\s/\\:@'"`<>(){}[\],;]+:[^\s/\\@'"`<>(){}[\],;]+)@[A-Za-z0-9[]/gi,
    group: 2,
    valid: (m) => {
      const [user, key] = [m[2]!.slice(0, m[2]!.indexOf(":")), m[2]!.slice(m[2]!.indexOf(":") + 1)];
      return !!key && !isTemplate(user) && !isTemplate(key);
    },
  },
  // A query parameter with a credential name and a written value (not a template): `?api_key=…`, `&token=…`.
  {
    type: "token_in_url",
    re: /(?:[?&]|&amp;)(?:api[_-]?key|apikey|access[_-]?token|auth[_-]?token|refresh[_-]?token|id[_-]?token|token|secret|client[_-]?secret|password|passwd|pwd|signature|sig|key)=([A-Za-z0-9._~+/=%-]{8,})/gi,
    group: 1,
    valid: (m) => !isTemplate(m[1]!.replace(/%[0-9A-F]{2}/gi, "")),
  },
  { type: "aws_key", re: /(?<![A-Za-z0-9])(?:AKIA|ASIA)[0-9A-Z]{16}(?![A-Za-z0-9])/g },
  { type: "token_github", re: /(?<![A-Za-z0-9_])(?:gh[pousr]_[A-Za-z0-9]{36,}|github_pat_[A-Za-z0-9_]{50,})(?![A-Za-z0-9_])/g },
  // `sk-…` (OpenAI, Anthropic `sk-ant-…`): not stuck to another word (`task-sk-list`) and with the mix of a generated key.
  { type: "api_key", re: /(?<![\w-])sk-(?:[a-z]+-)*[A-Za-z0-9_-]{20,}(?![\w-])/g, valid: (m) => mixed(m[0].slice(3)) },
  { type: "stripe_key", re: /(?<![\w-])(?:sk|rk)_(?:live|test)_[A-Za-z0-9]{16,}(?![\w-])/g },
  { type: "token_slack", re: /(?<![\w-])xox[bpas]-\d{6,}-[A-Za-z0-9-]{10,}/g },
  // JWT: three base64url parts, the first two start with the encoded `{"` (`eyJ`). A stray `eyJ` is not enough.
  { type: "jwt", re: /(?<![\w-])eyJ[A-Za-z0-9_-]{10,}\.eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}/g },
];

const typeOf = (p: Pattern, m: RegExpExecArray) => (typeof p.type === "function" ? p.type(m) : p.type);

/** The text's obvious secrets, in order of appearance and without overlapping, with the masked sample. */
export function findSecrets(text: string): SecretFinding[] {
  const all: SecretFinding[] = [];
  for (const p of PATTERNS) {
    p.re.lastIndex = 0;
    for (let m = p.re.exec(text); m; m = p.re.exec(text)) {
      if (p.valid && !p.valid(m)) continue;
      const segment = p.group ? m[p.group]! : m[0];
      // The group is always the last part of the match (or nearly: `@` and a character follow it), so its last occurrence.
      const position = p.group ? m.index + m[0].lastIndexOf(segment) : m.index;
      all.push({ type: typeOf(p, m), sample: `${segment.substring(0, 4)}…`, position: position, long: segment.length });
    }
  }
  all.sort((a, b) => a.position - b.position || b.long - a.long);
  const out: SecretFinding[] = [];
  let end = -1;
  for (const h of all) {
    if (h.position < end) continue;
    out.push(h);
    end = h.position + h.long;
  }
  return out;
}

/** The text with each obvious secret replaced by `[secreto oculto: <type>]`. */
export function maskSecrets(text: string): string {
  return maskWithReport(text).text;
}

/** Like `maskSecrets`, and also what was masked (to warn how many and of what kind, without the value). */
export function maskWithReport(text: string): { text: string; findings: SecretFinding[] } {
  const findings = findSecrets(text);
  if (!findings.length) return { text: text, findings: findings };
  let out = "";
  let from = 0;
  for (const h of findings) {
    out += text.substring(from, h.position) + `[secreto oculto: ${h.type}]`;
    from = h.position + h.long;
  }
  return { text: out + text.substring(from), findings: findings };
}

/** "N possible secrets masked in <where> (types)": the notice line, with no value. */
export function secretsNotice(findings: SecretFinding[], where: string): string {
  const types = [...new Set(findings.map((h) => h.type))].sort();
  return `${findings.length} ${findings.length === 1 ? "possible secret" : "possible secrets"} hidden in ${where} (${types.join(", ")}): FlowBrain never writes them in clear; move them out of the code (environment variables, a secret manager)`;
}

/**
 * The URL without what must not be stored: `user:password@` of the host, the query string and the fragment. Scheme, host
 * and path remain. It does not break what is not an absolute URL: a relative path (`/items/{id}`), a template
 * (`${API}/items`, with the `?` inside `${…}` intact) or a text with no scheme; for those only the query string and the
 * fragment are cut.
 */
export function cleanUrl(url: string): string {
  // Cut at the first `?` or `#` outside braces (`${qs ? `?${qs}` : ""}` is part of the template, not a query).
  let level = 0;
  let cut = url.length;
  for (let i = 0; i < url.length; i++) {
    const c = url[i];
    if (c === "{") level++;
    else if (c === "}") level = Math.max(0, level - 1);
    // `#{x}` is Ruby/CoffeeScript interpolation, not a fragment.
    else if ((c === "?" || (c === "#" && url[i + 1] !== "{")) && level === 0) {
      cut = i;
      break;
    }
  }
  const withoutQuery = url.substring(0, cut);
  // `scheme://authority/path` or `//authority/path`: the authority loses what goes up to the last `@`.
  const m = /^((?:[a-z][a-z0-9+.-]*:)?\/\/)([^/]*)(.*)$/i.exec(withoutQuery);
  if (!m) return withoutQuery;
  const authority = m[2]!;
  const atSign = authority.lastIndexOf("@");
  return m[1]! + (atSign >= 0 ? authority.substring(atSign + 1) : authority) + m[3]!;
}
