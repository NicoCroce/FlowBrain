import { describe, expect, it } from "vitest";
import { blockAt } from "../../src/changes/block.js";

/** The text of the block that starts at the line with `mark`. */
const block = (text: string, mark: string) => {
  const ls = text.split("\n"), b = blockAt(ls, ls.findIndex((l) => l.includes(mark)) + 1);
  return b && ls.slice(b.from - 1, b.to).join("\n");
};

describe("the block that starts at a line", () => {
  it("JavaScript: from `it(` to its `});`, blank lines included, and nothing of the next one", () => {
    const one = ["  it('a', async () => {", "    const x = {", "      b: 1,", "    };", "", "    try {", "      run(x);", "    } catch (e) {", "      expect(e).toBe(1);", "    }", "  });"].join("\n");
    const t = ["describe('s', () => {", one, "", "  it('short', () => expect(1).toBe(1));", "});"].join("\n");
    expect(block(t, "it('a'")).toBe(one);
    // A one-line test does not take the closing of the group around it.
    expect(block(t, "it('short'")).toBe("  it('short', () => expect(1).toBe(1));");
    expect(block(t, "describe('s'")).toBe(t);
  });
  it("a signature over several lines and a text that starts at the margin", () => {
    const f = ["function f(", "  a: string,", "): void {", "  a.trim();", "}"].join("\n");
    expect(block(`${f}\nconst z = 1;`, "function f")).toBe(f);
    const s = ["it('sql', () => {", "  const q = `", "SELECT 1", "FROM t`;", "  run(q);", "});"].join("\n");
    expect(block(`${s}\nit('b', () => {});`, "it('sql'")).toBe(s);
  });
  it("Python by its indentation, Ruby to its `end`, and the marks above a Java or PHP test", () => {
    const py = ["def test_a(", "    client,", "):", "    assert client", "", "    assert True"].join("\n");
    expect(block(`${py}\n\n\ndef test_b():\n    pass`, "def test_a")).toBe(py);
    const rb = ['  it "works" do', "    expect(1).to eq 1", "  end"].join("\n");
    expect(block(`describe X do\n${rb}\nend`, "works")).toBe(rb);
    const java = ["  @Test", "  @DisplayName(\"x\")", "  void pays() {", "    pay();", "  }"].join("\n");
    expect(block(`class T {\n${java}\n}`, "void pays")).toBe(java);
  });
  it("a bracket alone inside a text does not take the rest of the file", () => {
    const t = ["it('a', () => {", "  x(/\\(/);", "});", "it('b', () => {", "  y();", "});"].join("\n");
    expect(block(t, "it('a'")).toBe(t.split("\n").slice(0, 3).join("\n"));
  });
  it("a line the file does not have is no block", () => {
    expect(blockAt(["a"], 5)).toBeNull();
    expect(blockAt(["a", ""], 2)).toBeNull();
  });
});
