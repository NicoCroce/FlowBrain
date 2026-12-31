import { describe, expect, it } from "vitest";
import { MARKDOWN_JS } from "../src/viewer-markdown.js";

const window: Record<string, any> = {};
new Function("window", MARKDOWN_JS)(window);
const md = (t: string, breaks = true): string => window["viewerMarkdown"](t, breaks);

describe("the Markdown of a description", () => {
  it("reads headings, emphasis, code and line breaks", () => {
    expect(md("**Asked by:** Ana · `docs/a_b.md`\nsecond line\n\n## What changes\n\ntext")).toBe("<p><strong>Asked by:</strong> Ana · <code>docs/a_b.md</code><br>second line</p><h3>What changes</h3><p>text</p>");
    expect(md("a\nb", false)).toBe("<p>a b</p>");
    expect(md("*one* _two_ ~~three~~ snake_case_name 2 * 3 * 4 \\*no\\*")).toBe("<p><em>one</em> <em>two</em> <del>three</del> snake_case_name 2 * 3 * 4 *no*</p>");
    expect(md("`a **b** <c>`")).toBe("<p><code>a **b** &#60;c&#62;</code></p>");
  });

  it("reads lists: numbered, nested, with tasks and with lines that go on", () => {
    expect(md("1. **One:** a\n   goes on\n2. two\n\n3. three")).toBe("<ol><li><strong>One:</strong> a<br>goes on</li><li>two</li><li>three</li></ol>");
    expect(md("- a\n  - b\n    - c\n- d")).toBe("<ul><li>a<ul><li>b<ul><li>c</li></ul></li></ul></li><li>d</li></ul>");
    expect(md("- [x] done\n- [ ] left")).toBe('<ul><li class="md-task"><input type="checkbox" disabled checked><div>done</div></li><li class="md-task"><input type="checkbox" disabled><div>left</div></li></ul>');
    expect(md("4. four")).toBe('<ol start="4"><li>four</li></ol>');
    expect(md("- a\n\n  ```\n  - x\n  ```\n- b")).toBe('<ul><li>a<pre class="md-code"><code>- x</code></pre></li><li>b</li></ul>');
  });

  it("reads tables, code blocks, quotes and lines", () => {
    expect(md("| a | b |\n|---|:-:|\n| 1 | `x` |\n| 2 |")).toBe('<div class="md-table"><table><thead><tr><th>a</th><th>b</th></tr></thead><tbody><tr><td>1</td><td><code>x</code></td></tr><tr><td>2</td><td></td></tr></tbody></table></div>');
    expect(md("```ts\nconst a = 1;\n\n# no\n```\nafter")).toBe('<pre class="md-code"><code>const a = 1;\n\n# no</code></pre><p>after</p>');
    expect(md("> one\n> - two\n\n---")).toBe("<blockquote><p>one</p><ul><li>two</li></ul></blockquote><hr>");
    expect(md("a | b\nnot a table")).toBe("<p>a | b<br>not a table</p>");
  });

  it("only links to the web, and never runs what comes in the text", () => {
    expect(md("[PR](https://e.org/a?b=1&c=(2)) and https://e.org/x_y_z.")).toBe('<p><a href="https://e.org/a?b=1&#38;c=(2)" target="_blank" rel="noopener noreferrer">PR</a> and <a href="https://e.org/x_y_z" target="_blank" rel="noopener noreferrer">https://e.org/x_y_z</a>.</p>');
    expect(md("[a](javascript:alert(1)) [b](docs/x.md)")).toBe("<p>a b</p>");
    expect(md("![shot](https://e.org/i.png)")).toContain(">image: shot</a>");
    for (const t of ['<img src=x onerror=alert(1)>', '[x](https://e.org/"onmouseover="a)', '<script>a</script>', '| <b onclick=a> | b |\n|--|--|', "```\n<script>\n```", '[<b>](https://e.org)']) expect(md(t).replace(/<\/?(?:p|a|code|pre|div|table|thead|tbody|tr|th)(?: (?:href="[^"<>]*"|target="_blank"|rel="noopener noreferrer"|class="md-[a-z]+"))*>/g, ""), t).not.toMatch(/[<>"]/);
    expect(md("<!-- template -->\ntext\n<details><summary>More</summary>\n\n- a\n</details>")).toBe("<p>text</p><p><strong>More</strong></p><ul><li>a</li></ul>");
  });

  it("ends with any text, and soon", () => {
    const t = Date.now();
    for (const x of ["", "- ", "1.", "```", "> ".repeat(500), "- ".repeat(2000), "*".repeat(5000), "`".repeat(5000), "[".repeat(5000), "**a ".repeat(3000), "_a ".repeat(3000), "|".repeat(5000) + "\n" + "|-".repeat(2000), " ".repeat(5000) + "x", "https://" + "(".repeat(5000)]) expect(typeof md(x)).toBe("string");
    expect(Date.now() - t).toBeLessThan(2_000);
  });
});
