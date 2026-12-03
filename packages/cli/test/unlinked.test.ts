import { cp, mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { setLocale } from "../src/locale.js";
import { execute } from "../src/main.js";
import { unlinkedNotices } from "../src/state.js";

const F = (p: string) => resolve(dirname(fileURLToPath(import.meta.url)), "../../../fixtures", p);

let dir: string, root: string;
const brain = (...args: string[]) => execute([...args, "--root", root], {}, dir);
const page = (id: string, name: string) => `---\nid: ${id}\ntype: queue\nname: ${name}\nsummary: A queue nothing publishes to or consumes from.\nstatus: active\norigin: curated\n---\n\n# ${name}\n`;

beforeAll(async () => {
  dir = await mkdtemp(join(tmpdir(), "brain-unlinked-"));
  root = join(dir, "brain");
  const clone = join(dir, "shop");
  for (const d of ["product", "technology"]) await cp(F(`checkout/${d}`), join(root, d), { recursive: true });
  await cp(F("repos/shop"), clone, { recursive: true });
  await mkdir(join(clone, ".git/refs/heads"), { recursive: true });
  await writeFile(join(clone, ".git/HEAD"), "ref: refs/heads/main\n");
  await writeFile(join(clone, ".git/refs/heads/main"), `${"a".repeat(40)}\n`);
  expect((await brain("index", clone)).code).toBe(0);
});
afterAll(async () => {
  await rm(dir, { recursive: true, force: true });
});

describe("pieces left with no relation are said after compiling and in status", () => {
  it("a graph where everything is joined says nothing", async () => {
    const c = await brain("compile");
    expect(c.code).toBe(0);
    expect(c.stdout).not.toContain("no relation");
    const j = JSON.parse((await brain("status", "--json")).stdout) as { unlinked: unknown[] };
    expect(j.unlinked).toEqual([]);
  });

  it("a whole type alone is warned when compiling and is a gap of status, with every id in --json", async () => {
    for (const n of ["a", "b"]) await writeFile(join(root, "technology", `queue-${n}.md`), page(`queue-${n}`, `Queue ${n}`));
    const c = await brain("compile");
    expect(c.code).toBe(0);
    expect(c.stdout).toContain('warning: "queue" pieces with no relation to anything: 2 of 2 (all of them: more likely a reading rule of the index than the project) — queue-a, queue-b.');
    const e = await brain("status");
    expect(e.stdout).toContain('"queue" pieces with no relation to anything (all of them: likely a reading rule, not the project): 2 — queue-a, queue-b');
    const j = JSON.parse((await brain("status", "--json")).stdout) as { unlinked: unknown[] };
    expect(j.unlinked).toEqual([{ type: "queue", total: 2, ids: ["queue-a", "queue-b"] }]);
  });

  it("the line says how many of the type, how many it leaves out and where the rest are, in English or Spanish", () => {
    const nodes = [...Array.from({ length: 7 }, (_, i) => ({ id: `svc-web:component:C${i}`, type: "component" })), { id: "svc-web:component:Used", type: "component" }, { id: "svc-web", type: "svc" }];
    const graph = { nodes, edges: [{ from: "svc-web", to: "svc-web:component:Used" }] };
    expect(unlinkedNotices(graph)).toEqual([
      '"component" pieces with no relation to anything: 7 of 8 — svc-web:component:C0, svc-web:component:C1, svc-web:component:C2, svc-web:component:C3, svc-web:component:C4, and 2 more (flowbrain status --json lists them). The viewer\'s 3D map lists them and says why.',
    ]);
    setLocale("es");
    try {
      expect(unlinkedNotices(graph)[0]).toContain('piezas "component" sin ninguna relación: 7 de 8 — svc-web:component:C0');
      expect(unlinkedNotices(graph)[0]).toContain("y 2 más (flowbrain status --json las lista)");
    } finally {
      setLocale("en");
    }
  });
});
