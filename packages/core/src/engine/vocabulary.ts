import { cmp } from "../canonical.js";
import { IS_TEST } from "../features.js";
import { layerOf } from "../layers.js";
import { index } from "./code.js";
import type { Context } from "./context.js";
import type { Concept } from "./structure.js";
import { nameWords } from "./words.js";

/**
 * How the product, the code and the tables call the same things (dec. 406): the facts from which a person and their agent
 * define the project's words. FlowBrain does not decide that "Licencia" and `Certificates` are the same: it puts them side by
 * side, because the feature is written there.
 */
export interface Vocabulary {
  /** Per feature: its name, the folders its code is in and the tables it touches. */
  features: Array<{ name: string; folders: string[]; tables: string[] }>;
  /** Domain types of a repo with the same name in different folders: the same thing twice, or two things that share a word. */
  sameName: Array<{ name: string; files: string[] }>;
}

/** Names of a shape, not of a thing of the business. */
const SHAPE = /(Props|State|Row|Options|Result|Response|Request|Dto|DTO|Params|Input|Output|Payload|Args|Config)s?$/;

export function vocabulary(ctx: Context): Vocabulary {
  const ix = index(ctx), nameOf = (id: string) => ctx.node.get(id)?.name ?? id;
  const folder = (x: string) => (/\.[^/]+$/.test(x) ? x.slice(0, Math.max(x.lastIndexOf("/"), x.indexOf(":") + 1)) : x);
  const features = [...ix.cards.values()]
    .filter((c) => c.code.length && ctx.node.get(c.id)?.type === "feat")
    .map((c) => {
      const all = [...new Set(c.code.map(folder))].sort(cmp);
      // A folder inside another that is already there adds nothing.
      return { name: nameOf(c.id), folders: all.filter((x) => !all.some((y) => y !== x && x.startsWith(`${y}/`))), tables: [...new Set((c.data ?? []).map((d) => nameOf(d.table)))].sort(cmp) };
    })
    .sort((a, b) => cmp(a.name, b.name));
  const types = new Map<string, Set<string>>();
  for (const [f, e] of ix.structure) {
    if (IS_TEST.test(f) || layerOf(f) !== "domain") continue;
    // The front and the back of one repo declare the same type on purpose: only within the same top folder.
    const top = f.slice(0, f.includes("/") ? f.indexOf("/") : f.length);
    for (const s of e.symbols) if (/class|interface|type|enum|struct|record/i.test(s.type) && !SHAPE.test(s.name)) (types.get(`${top} ${s.name}`) ?? types.set(`${top} ${s.name}`, new Set()).get(`${top} ${s.name}`)!).add(f);
  }
  const sameName = [...types].filter(([, fs]) => new Set([...fs].map(folder)).size > 1).map(([k, fs]) => ({ name: k.slice(k.lastIndexOf(" ") + 1), files: [...fs].sort(cmp) })).sort((a, b) => cmp(a.name, b.name) || cmp(a.files[0]!, b.files[0]!));
  return { features, sameName };
}

/** The same word, or the same with a plural ending. */
const sameWord = (a: string, b: string) => a === b || (Math.min(a.length, b.length) >= 4 && Math.abs(a.length - b.length) <= 2 && (a.startsWith(b) || b.startsWith(a)));

/** The confirmed concepts a text names, by any of their names: whoever searches one learns how else it is called. */
export function conceptsIn(ctx: Context, text: string): Concept[] {
  const words = nameWords(text);
  return (ctx.architectureRules?.concepts ?? []).filter((c) => !c.proposed && [c.name, ...(c.also ?? [])].some((n) => { const ws = nameWords(n); return ws.length > 0 && ws.every((w) => words.some((x) => sameWord(w, x))); }));
}
