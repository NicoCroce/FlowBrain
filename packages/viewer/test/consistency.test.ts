import { readdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

/**
 * The viewer is CSS and plain JavaScript inside strings: nothing checks that a class, an action or a CSS variable has
 * the same name where it is written and where it is read. A rename applied to one side only leaves the screen without
 * styles (empty bars, a grey 3D map) or a button that does nothing. These tests read the sources and compare both sides.
 */
const SRC = join(dirname(fileURLToPath(import.meta.url)), "..", "src");
const files = readdirSync(SRC).filter((f) => f.endsWith(".ts"));
const source = Object.fromEntries(files.map((f) => [f, readFileSync(join(SRC, f), "utf8")]));

/** Where each file keeps CSS: the page's <style>, the trace's styles and the ones the 3D map injects. */
function cssRegions(file: string, text: string): Array<[number, number]> {
  if (file === "viewer.ts") return [[text.indexOf("<style>"), text.indexOf("</style>")]];
  if (file === "base-css.ts" || file === "app-css.ts") return [[text.indexOf("export const"), text.length]];
  if (file === "viewer-changes-css.ts") return [[text.indexOf("export const CHANGES_CSS"), text.length]];
  if (file === "viewer-neuron.ts") return [[text.indexOf("export const NEURON_CSS"), text.indexOf("export const NEURON_JS")]];
  if (file === "viewer-shell.ts") return [[text.indexOf("export const SHELL_CSS"), text.indexOf("export const SHELL_JS")]];
  if (file === "viewer-trace.ts") return [[text.indexOf("export const TRACE_CSS"), text.length]];
  if (file === "viewer-3d.ts") {
    const a = text.indexOf("st.textContent = ");
    return [[a, text.indexOf("document.head.appendChild(st)", a)]];
  }
  return [];
}

let css = "";
let js = "";
for (const [file, text] of Object.entries(source)) {
  let last = 0;
  for (const [a, b] of cssRegions(file, text)) {
    expect(a, `${file}: CSS region not found`).toBeGreaterThanOrEqual(0);
    css += text.slice(a, b) + "\n";
    js += text.slice(last, a);
    last = b;
  }
  js += text.slice(last) + "\n";
}

const cssClasses = new Set([...css.replace(/\{[^{}]*\}/g, "{}").matchAll(/\.(-?[a-zA-Z_][\w-]*)/g)].map((m) => m[1]!));
const inJs = (word: string) => new RegExp(`(?<![\\w-])${word.replace(/[-]/g, "\\-")}(?![\\w-])`).test(js);

describe("the viewer's CSS and JavaScript use the same names", () => {
  it("every styled class is written by the page or its JavaScript", () => {
    // Built from a value: "layer-" + layer, "tz-" + step type.
    const BUILT = [/^layer-(entry|logic|domain|data|interface|no_layer|others)$/, /^tz-(front|http|back|table|ext|queue)$/];
    // Styled but not painted today (they were not before the English names either).
    const UNUSED = new Set(["m3-links", "m3-stats", "rq-after", "status-dubious", "summary-impact"]);
    // Not classes: property accesses inside the JavaScript that builds the CSS text.
    const NOT_A_CLASS = new Set(["textContent", "stringify", "raw"]);
    const orphan = [...cssClasses].filter((c) => !NOT_A_CLASS.has(c) && !UNUSED.has(c) && !BUILT.some((r) => r.test(c)) && !inJs(c));
    expect(orphan).toEqual([]);
    expect(js).toContain('class="layer layer-\' +');
    expect(js).toContain('class="tz-row tz-\' +');
  });

  it("every class a selector looks for is written somewhere", () => {
    const SELECTOR = /(?:querySelector(?:All)?|closest|matches)\(\s*(['"])((?:(?!\1).)*)\1/g;
    const rest = js.replace(SELECTOR, "");
    const wanted = new Set([...js.matchAll(SELECTOR)].flatMap((m) => [...m[2]!.matchAll(/\.(-?[a-zA-Z_][\w-]*)/g)].map((c) => c[1]!)));
    const missing = [...wanted].filter((c) => !new RegExp(`(?<![\\w-])${c.replace(/[-]/g, "\\-")}(?![\\w-])`).test(rest));
    expect(missing).toEqual([]);
  });

  it("every data-action a button carries is handled, and the diagram's buttons too", () => {
    const handled = (name: string, value: string) => new RegExp(`(?:${name})\\s*===\\s*["']${value}["']`).test(js);
    const actions = new Set([...js.matchAll(/data-action=\\?["']([\w-]+)/g)].map((m) => m[1]!));
    expect([...actions].filter((a) => !handled("action|act", a))).toEqual([]);
    // "fit" is the diagram's default button: any other value is compared by name.
    const dg = new Set([...js.matchAll(/data-dg=\\?["']([\w-]+)/g)].map((m) => m[1]!));
    expect([...dg].filter((a) => a !== "fit" && !handled("dataset\\.dg", a))).toEqual([]);
  });

  it("every data attribute the JavaScript reads from a click is written under the same name", () => {
    const camel = (s: string) => s.replace(/-([a-z0-9])/g, (_, c: string) => c.toUpperCase());
    const written = new Set([...js.matchAll(/data-([a-z][a-z0-9-]*)\s*=/g)].map((m) => camel(m[1]!)));
    // A segmented control writes `data-<name>` from its first argument: seg("group", …).
    for (const m of js.matchAll(/\bseg\("([\w-]+)"/g)) written.add(camel(m[1]!));
    for (const m of js.matchAll(/setAttribute\("data-([a-z0-9-]+)"/g)) written.add(camel(m[1]!));
    const read = new Set([...js.matchAll(/dataset\.([A-Za-z_]\w*)/g)].map((m) => m[1]!));
    // `var d = b.dataset;` and then `d.x`: every property read from that variable, in its file.
    for (const text of Object.values(source)) {
      for (const v of new Set([...text.matchAll(/(?:var|const|let)\s+(\w+)\s*=\s*[\w.()[\]"' ]*?\.dataset\s*[;,]/g)].map((m) => m[1]!))) {
        for (const m of text.matchAll(new RegExp(`(?<![\\w.])${v}\\.([A-Za-z_]\\w*)`, "g"))) read.add(m[1]!);
      }
    }
    expect(read.size).toBeGreaterThan(20);
    expect([...read].filter((r) => !written.has(r)).sort()).toEqual([]);
  });

  it("every CSS variable the JavaScript or the CSS reads is defined", () => {
    const defined = new Set([...css.matchAll(/(--[a-zA-Z][\w-]*)\s*:/g)].map((m) => m[1]!));
    // Set from JavaScript (setProperty): the detail's width and the header's height.
    const SET_BY_JS = new Set(["--right", "--header-height", "--agent-width"]);
    for (const v of SET_BY_JS) expect(js).toContain(`setProperty("${v}"`);
    const read = new Set([...(css + js).matchAll(/var\((--[a-zA-Z][\w-]*)/g)].map((m) => m[1]!));
    for (const m of js.matchAll(/\bcolor\("([\w-]+)"\)/g)) read.add("--" + m[1]);
    expect([...read].filter((v) => !defined.has(v) && !SET_BY_JS.has(v))).toEqual([]);
  });

  // A column's type can be a long enum or union: if its cell cannot wrap, the table comes out of the card.
  it("the card's tables and rows wrap long text instead of growing wider than the panel", () => {
    expect(css).toContain(".tz-table td{overflow-wrap:anywhere");
    expect(css).not.toMatch(/\.tz-table td,\.tz-table th\{[^}]*nowrap/);
    expect(css).not.toMatch(/\.tz-fx(-width)?\{[^}]*grid-template-columns:[^;}]*(?<!minmax\(0,)1fr/);
  });
});
