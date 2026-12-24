import { cmp } from "../canonical.js";
import type { GraphNode } from "../schema.js";
import type { Context } from "./context.js";
import { levenshtein, normalize } from "./tools.js";

/**
 * Search by words (dec. 389): what is asked as a phrase ("refund order", "cómo se cancela una reserva") is looked up word by
 * word in names, paths and page text. Rare words weigh more, words of the name more than those of the path or the text, and
 * what matches more of the phrase goes first. Deterministic and without a model: it does not translate or guess synonyms;
 * a word nobody uses comes out in `unmatched`, with the closest ones that do exist.
 */

/** Words that ask or connect and name nothing, in Spanish and English (already without accents). */
const EMPTY = new Set(
  (
    "a al algo ante asi aun cada como con cual cuales cuando de del desde donde dos e el ella ellos en entre era es esa ese eso esta estan estas este esto estos " +
    "fue ha hace hacen hacer hacia hay he la las le les lo los mas me mi mis muy ni no nos o para pero por porque puede puedo que quien quiero quiere se sea ser si sin sobre son su sus " +
    "tambien te tiene tienen todo todos tu un una unas uno unos va ver y ya yo necesito funciona funcionan " +
    "about an and any are as at be been but by can could did do does for from had has have how i if in into is it its just me my need not of on or our please " +
    "see should so some that the their them then there these they this those to up us want was we were what when where which who why will with work works would you your"
  ).split(" "),
);

/** Parts of a name: `RefundService.createOrder` → refund, service, create, order; `mp-endpoints/v2` → mp, endpoints, v2. */
export function nameWords(s: string): string[] {
  const apart = s.replace(/(\p{Ll}|\p{N})(\p{Lu})/gu, "$1 $2").replace(/(\p{Lu})(\p{Lu}\p{Ll})/gu, "$1 $2");
  return normalize(apart).split(/[^\p{L}\p{N}]+/u).filter((w) => w.length > 1);
}

/** The words of a question worth looking up, once each. */
export const queryWords = (s: string): string[] => [...new Set(nameWords(s))].filter((w) => !EMPTY.has(w));

/** The same word (1), the same with another ending (0.7: order/orders, reserva/reservas) or another word (0). */
function likeness(a: string, b: string): number {
  if (a === b) return 1;
  const [short, long] = a.length < b.length ? [a, b] : [b, a];
  return short.length >= 4 && long.length - short.length <= 2 && long.startsWith(short) ? 0.7 : 0;
}

/** Test code goes after the code it tests, unless the question is about tests. */
const TESTS = new Set(["test", "tests", "spec", "specs", "e2e"]);

const WEIGHT = { name: 3, path: 1, text: 1 } as const;

interface Doc {
  node?: GraphNode;
  symbol?: { name: string; key: string };
  /** How many words its name has: with the same match, the shorter name is more about it. */
  length: number;
  test: boolean;
}
type What = Pick<Doc, "node" | "symbol">;
interface WordsIndex {
  docs: Doc[];
  /** Word → document → weight of the best place where it appears. */
  places: Map<string, Map<number, number>>;
  /** The words used in names, to suggest from. */
  names: Set<string>;
}

const indexes = new WeakMap<Context, WordsIndex>();

function wordsIndex(ctx: Context): WordsIndex {
  const known = indexes.get(ctx);
  if (known) return known;
  const ix: WordsIndex = { docs: [], places: new Map(), names: new Set() };
  const add = (doc: What, name: string[], path: string[], text: string[]) => {
    const at = ix.docs.push({ ...doc, length: name.length, test: path.some((w) => TESTS.has(w)) }) - 1;
    for (const [words, weight] of [[name, WEIGHT.name], [path, WEIGHT.path], [text, WEIGHT.text]] as const) {
      for (const w of words) {
        const p = ix.places.get(w) ?? ix.places.set(w, new Map()).get(w)!;
        if ((p.get(at) ?? 0) < weight) p.set(at, weight);
      }
    }
    for (const w of name) ix.names.add(w);
  };
  // Without the repo or the service: a word of its name would match everything inside it.
  const inside = (id: string) => nameWords(id.slice(id.indexOf(":") + 1));
  for (const n of ctx.graph.nodes) {
    const cut = n.type === "file" ? n.name.lastIndexOf("/") + 1 : 0;
    // The page of a draft nobody wrote yet says the same in all of them: its text finds nothing.
    const written = n.summary !== null && !n.summary.startsWith("Draft:");
    add(
      { node: n },
      [n.name.slice(cut), ...(n.type === "file" ? [] : n.aliases)].flatMap(nameWords),
      inside(n.id),
      written ? nameWords(`${n.summary} ${ctx.prose.get(n.id) ?? ""}`) : [],
    );
  }
  for (const [name, keys] of ctx.code?.byName ?? []) for (const key of keys) add({ symbol: { name, key } }, nameWords(name), inside(key.slice(0, key.lastIndexOf("#"))), []);
  indexes.set(ctx, ix);
  return ix;
}

export interface WordHit extends What {
  /** Which words of the question it matched. */
  words: string[];
  score: number;
  /** How much of the question its name covers, 0 to 1, weighing each word by how rare it is. A word nobody uses counts as the rarest. */
  named: number;
}

export interface WordSearch {
  words: string[];
  hits: WordHit[];
  /** Words of the question that appear nowhere, each with the closest ones used in names. */
  unmatched: Array<{ word: string; similar: string[] }>;
}

/** Closest words used in names: a typo or the same root (registra → register). */
function similar(ix: WordsIndex, word: string): string[] {
  const max = word.length > 5 ? 2 : 1;
  const out: Array<[string, number]> = [];
  if (word.length < 4) return [];
  for (const n of ix.names) {
    if (n.length < 4) continue;
    const root = word.length > 5 && n.length > 5 && n.slice(0, 5) === word.slice(0, 5);
    const d = levenshtein(word, n, max);
    if (d <= max || root) out.push([n, Math.min(d, max + 1)]);
  }
  return out.sort((a, b) => a[1] - b[1] || ix.places.get(b[0])!.size - ix.places.get(a[0])!.size || cmp(a[0], b[0])).slice(0, 5).map(([n]) => n);
}

export function searchWords(ctx: Context, text: string, accepts: (h: What) => boolean = () => true): WordSearch {
  const words = queryWords(text);
  if (!words.length) return { words, hits: [], unmatched: [] };
  const ix = wordsIndex(ctx);
  const rarity = (howMany: number) => Math.log(1 + (ix.docs.length - howMany + 0.5) / (howMany + 0.5));
  const found = new Map<number, { words: string[]; score: number; rare: number; named: number }>();
  const unmatched: WordSearch["unmatched"] = [];
  let all = 0;
  for (const word of words) {
    const places = new Map<number, number>();
    for (const [w, at] of ix.places) {
      const same = likeness(word, w);
      if (same) for (const [doc, weight] of at) if ((places.get(doc) ?? 0) < weight * same) places.set(doc, weight * same);
    }
    const rare = rarity(places.size);
    all += rare;
    if (!places.size) unmatched.push({ word, similar: similar(ix, word) });
    for (const [doc, weight] of places) {
      if (!accepts(ix.docs[doc]!)) continue;
      const h = found.get(doc) ?? found.set(doc, { words: [], score: 0, rare: 0, named: 0 }).get(doc)!;
      h.words.push(word);
      h.score += rare * weight;
      h.rare += rare;
      if (weight > WEIGHT.path) h.named += rare;
    }
  }
  // What matches a common word only is noise next to something that matches the rare ones: at least half of the best.
  const best = [...found.values()].reduce((m, h) => Math.max(m, h.rare), 0);
  const aboutTests = words.some((w) => TESTS.has(w));
  const hits = [...found]
    .filter(([, h]) => h.rare >= best / 2)
    .map(([doc, h]) => {
      const { length, test, ...what } = ix.docs[doc]!;
      return { ...what, words: h.words, score: (h.score * h.rare) / all / (1 + length / 10) / (test && !aboutTests ? 2 : 1), named: h.named / all };
    });
  const id = (h: WordHit) => h.node?.id ?? h.symbol!.key;
  return { words, hits: hits.sort((a, b) => b.score - a.score || cmp(id(a), id(b))), unmatched };
}
