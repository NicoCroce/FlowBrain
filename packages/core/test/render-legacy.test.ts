import { describe, expect, it } from "vitest";
import { applyBacklinks, END_MARK, START_MARK, withoutLegacyBacklinks, type Graph } from "../src/index.js";

const graph = { nodes: [], edges: [] } as unknown as Graph;
const LEGACY = "<!-- brain:backlinks:inicio -->\n## Backlinks\n\n- [[svc-app]] - implementa\n<!-- brain:backlinks:fin -->";

describe("backlinks written before the English markers", () => {
  it("a page that only has the old block gets the new one instead of keeping both", () => {
    const out = applyBacklinks(`# Pagos\n\nCobra el carrito.\n\n${LEGACY}\n`, "feat-pagos", graph, "product/feat-pagos.md");
    expect(out).not.toContain("brain:backlinks:inicio");
    expect(out).not.toContain("implementa");
    expect(out.split(START_MARK)).toHaveLength(2);
    expect(out.startsWith("# Pagos\n\nCobra el carrito.\n\n" + START_MARK)).toBe(true);
  });

  it("a page left with both blocks loses the old one, and compiling it again changes nothing", () => {
    const both = `# Pagos\n\nCobra el carrito.\n\n${LEGACY}\n\n${START_MARK}\n## Backlinks\n\n_Sin backlinks._\n${END_MARK}\n`;
    const out = applyBacklinks(both, "feat-pagos", graph, "product/feat-pagos.md");
    expect(out).not.toContain("brain:backlinks:inicio");
    expect(out.split(START_MARK)).toHaveLength(2);
    expect(applyBacklinks(out, "feat-pagos", graph, "product/feat-pagos.md")).toBe(out);
  });

  it("a page without the old block is left as it is", () => {
    const body = "# Pagos\n\nHabla de backlinks sin tener el bloque.\n";
    expect(withoutLegacyBacklinks(body)).toBe(body);
  });
});
