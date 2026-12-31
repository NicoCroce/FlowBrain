import type { Contract } from "./schema.js";

type Shapes = Record<string, Record<string, string>>;

/** Names of shapes a type text mentions: `Order[] | null` → `Order`; `Record<string, Line>` → `Line`. */
export function shapesIn(text: string, shapes: Shapes): string[] {
  const out: string[] = [];
  const see = (t: string) => {
    const s = t.trim();
    if (Object.hasOwn(shapes, s)) return void out.push(s);
    const inner = /^\((.*)\)(?:\[\])+$/.exec(s)?.[1] ?? /^(.+?)(?:\[\])+$/.exec(s)?.[1] ?? /^Record<string, (.*)>$/.exec(s)?.[1];
    if (inner) see(inner);
    else if (s.includes(" | ")) for (const p of s.split(" | ")) see(p);
  };
  see(text);
  return out;
}

/** Every shape a type reaches, its fields' included, with the validations of each. */
export function reachedTypes(text: string, contract: Pick<Contract, "types" | "rules">): { types: Shapes; rules: Record<string, Record<string, string[]>> } {
  const names = new Set(shapesIn(text, contract.types));
  // A set grows while it is walked: a shape that names itself is seen once.
  for (const n of names) for (const t of Object.values(contract.types[n]!)) for (const m of shapesIn(t, contract.types)) names.add(m);
  const types: Shapes = {}, rules: Record<string, Record<string, string[]>> = {};
  for (const n of names) {
    types[n] = contract.types[n]!;
    if (contract.rules?.[n]) rules[n] = contract.rules[n]!;
  }
  return { types, rules };
}
