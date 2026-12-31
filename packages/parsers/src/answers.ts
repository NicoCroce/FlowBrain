import { join } from "node:path";
import { cmp, IS_TEST } from "@flowbrain/core";
import { readText } from "./read-text.js";
import { commentsOf } from "./reasons.js";
import type { Extraction, RawAnswer, SourceRepo } from "./types.js";

/**
 * What a method changes in the browser of whoever called it, with no table or service behind (dec. 419): it clears a cookie or
 * ends the session. A logout often does nothing else, and its walk ends there: in the answer.
 *
 * Only clearing counts. Setting a cookie does not: a login that sets one and reaches no table is a walk that was cut.
 *
 * It works on the text, with the usual ways of each language and its frameworks. What it does not recognize stays as a gap,
 * which a person can close with "it ends here".
 */
type What = RawAnswer["what"];
/** `re` ends at the opening parenthesis of the call when `args` or the name of the cookie have to be read. */
interface Way { what: What; re: RegExp; args?: RegExp }

const cookie = (re: RegExp, args?: RegExp): Way => ({ what: "clears_cookie", re, ...(args ? { args } : {}) });
const session = (re: RegExp): Way => ({ what: "ends_session", re });

const EXPIRED = /\bmax-?age["']?\s*[:=]\s*-?[01]\b(?!\s*\*)|\bexpires["']?\s*[:=]\s*(?:new Date\(\s*(?:0|["']1970[^)]*)\s*\)|Thu, 0?1 Jan 1970)/i;
const JVM: Way[] = [
  cookie(/\.(?:setMaxAge|maxAge)\(/g, /^\s*(?:0L?|Duration\.ZERO)\s*$/),
  session(/\b\w*session(?:\(\w*\))?\??\.invalidate\(/gi),
  session(/\bSecurityContextLogoutHandler\(\)\.logout\(/g),
  session(/\bSecurityContextHolder\.clearContext\(/g),
  session(/\bsessions\.clear(?:<\w+>)?\(/g),
];
const WAYS: Array<[RegExp, Way[]]> = [
  [/\.(?:[cm]?[jt]sx?|vue|svelte|astro)$/i, [
    cookie(/\.clearCookie\s*\(/g),
    cookie(/\bdeleteCookie\s*\(/g, /^\s*(?:c|ctx|context|event|req|res)\b/),
    cookie(/\bcookies?(?:Store)?(?:\(\s*\))?\)?\??\.delete\s*\(/g),
    cookie(/\b(?:res|response|reply|cookies?(?:Store)?(?:\(\s*\))?)\)?\??\.(?:cookie|setCookie|set|setHeader|header|append)\s*\(/g, EXPIRED),
    session(/\bsession\??\.destroy\s*\(/g),
    session(/\breq(?:uest)?\??\.log[oO]ut\s*\(/g),
    session(/\breq(?:uest)?\.session\s*=\s*null\b/g),
  ]],
  [/\.py$/i, [
    cookie(/\.(?:delete_cookie|del_cookie|unset_cookie)\(/g),
    cookie(/\.set_cookie\(/g, /\b(?:max_age|expires)\s*=\s*0\b/),
    session(/(?<![\w.])logout\(/g),
    session(/\blogout_user\(/g),
    session(/\brequest\.session\.(?:flush|clear)\(/g),
    session(/(?<![\w.])session\.(?:clear|pop)\(/g),
  ]],
  [/\.php$/i, [
    cookie(/(?<![\w>:$])setcookie\(/g, /\btime\(\)\s*-|^\s*[^,]+,\s*(?:""|''|null)\s*(?:,\s*-?[01]\s*(?:,|$)|$)/),
    cookie(/\bCookie::(?:forget|expire)\(/g),
    cookie(/->(?:withoutCookie|clearCookie)\(/g),
    session(/(?<![\w>:$])session_(?:destroy|unset)\(/g),
    session(/\bAuth::(?:guard\([^)]*\)->)?logout\(/g),
    session(/\bauth\([^)]*\)(?:->guard\([^)]*\))?->logout\(/g),
    session(/\bsession\(\)->(?:invalidate|flush)\(/g),
  ]],
  [/\.rb$/i, [
    cookie(/\bcookies(?:\.(?:signed|encrypted|permanent))?\.delete\b[ (]/g),
    session(/\breset_session\b/g),
    session(/(?<![\w.])session\.(?:delete|clear|destroy)\b/g),
    session(/(?<![\w.:])sign_out\b/g),
  ]],
  [/\.go$/i, [
    cookie(/\.ClearCookie\(/g),
    cookie(/\.SetCookie\(/g, /,\s*-\d+\s*,|\bMaxAge:\s*-\d/),
    cookie(/\bMaxAge\s*[:=]\s*-\d/g),
  ]],
  [/\.cs$/i, [
    cookie(/\bCookies\.Delete\(/g),
    session(/\.SignOutAsync\(/g),
    session(/\bSession\.(?:Clear|Abandon)\(/g),
  ]],
  [/\.(?:java|kts?|scala|groovy)$/i, JVM],
];
const WORTH = /cookie|session|log_?out|sign_?out|clearContext|max-?_?age/i;

/** The arguments of a call, from its opening parenthesis: up to the one that closes it, minding the strings. */
function argumentsAt(text: string, open: number): string {
  let depth = 0, quote = "";
  for (let i = open; i < text.length; i++) {
    const ch = text[i]!;
    if (quote) {
      if (ch === "\\") i++;
      else if (ch === quote) quote = "";
    } else if (ch === '"' || ch === "'" || ch === "`") quote = ch;
    else if (ch === "(" || ch === "[" || ch === "{") depth++;
    else if ((ch === ")" || ch === "]" || ch === "}") && --depth === 0) return text.slice(open + 1, i);
  }
  return text.slice(open + 1);
}

/** The cookie it names, if it is written there. */
function cookieName(args: string): string | undefined {
  const header = /^\s*["'`]set-cookie["'`]\s*,\s*\[?\s*["'`]([\w.-]+)=/i.exec(args);
  if (header) return header[1];
  return (/\bName:\s*"([^"]+)"/.exec(args) ?? /^\s*(?:\w+\s*,\s*)?["'`]([\w.:-]+)["'`]/.exec(args) ?? /^\s*:(\w+)/.exec(args))?.[1];
}

/** Where a file clears a cookie or ends the session. One per line and kind. */
export function answersIn(path: string, text: string): RawAnswer[] {
  const ways = WAYS.find(([re]) => re.test(path))?.[1];
  if (!ways || !WORTH.test(text)) return [];
  const comments = commentsOf(path, text), out: RawAnswer[] = [];
  for (const w of ways) for (const m of text.matchAll(w.re)) {
    const line = text.slice(0, m.index).split("\n").length;
    if (comments.some((c) => line >= c.line && line <= c.end && (c.alone || c.text.some((t) => t.includes(m[0]))))) continue;
    // Its own definition (`def logout(request):`) is not a call.
    if (/\b(?:def|function|func|fun)\s+$/.test(text.slice(Math.max(0, m.index - 12), m.index))) continue;
    const end = m.index + m[0].length, called = m[0].endsWith("("), args = called ? argumentsAt(text, end - 1) : (text.slice(end).split("\n")[0] ?? "");
    if (w.args && !w.args.test(args)) continue;
    if (out.some((x) => x.line === line && x.what === w.what)) continue;
    const name = w.what === "clears_cookie" ? cookieName(args) : undefined;
    out.push({ line, what: w.what, ...(name ? { name } : {}) });
  }
  return out.sort((a, b) => a.line - b.line || cmp(a.what, b.what));
}

export function addAnswers(repo: SourceRepo, x: Extraction): void {
  for (const f of x.files) {
    if (IS_TEST.test(f.path)) continue;
    let text: string;
    try {
      text = readText(join(repo.root, f.path));
    } catch {
      continue;
    }
    const found = answersIn(f.path, text);
    if (found.length) f.answers = found;
  }
}
