import { readFile } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import type { Graph } from "@flowbrain/core";
import { flowNetwork, traceability } from "@flowbrain/core";
import { renderViewer } from "../src/index.js";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "../../..");
const graph = async () => JSON.parse(await readFile(join(ROOT, "fixtures/checkout/expected/graph.json"), "utf8")) as Graph;

// Parsed as the browser does: the raw text of the script, with no unescaping.
const data = (html: string) => JSON.parse(/<script type="application\/json" id="data">([\s\S]*?)<\/script>/.exec(html)![1]!) as { nodes: Array<{ id: string; n: string }>; edges: unknown[]; initialTypes: string[] };

describe("viewer.html", () => {
  it("it is deterministic, self-contained and carries the whole graph", async () => {
    const g = await graph();
    const a = renderViewer(g);
    expect(renderViewer(g)).toBe(a);
    // No reference to the network: everything is embedded.
    expect(renderViewer(g)).not.toMatch(/<script[^>]+src=|<link[^>]+href="(?!data:)|https?:\/\//);
    const d = data(a);
    expect(d.nodes.map((n) => n.id)).toEqual(g.nodes.map((n) => n.id));
    expect(d.edges).toHaveLength(g.edges.length);
    expect(d.initialTypes).toEqual(["feat", "screen", "endpoint", "svc", "ext"]);
  });

  it("text with an HTML comment or a closing script tag neither breaks the data nor closes the script", async () => {
    const g = await graph();
    const name = "<!-- brain:backlinks:start --> </script><script>alert(1)</script>";
    g.nodes[0] = { ...g.nodes[0]!, name };
    const html = renderViewer(g);
    const block = /<script type="application\/json" id="data">([\s\S]*?)<\/script>/.exec(html)![1]!;
    expect(block).not.toMatch(/<!--|<\/script/i);
    expect(data(html).nodes[0]!.n).toBe(name);
  });

  it("the agent request is one for the whole viewer: tray in the top bar, one panel, and before the screens", async () => {
    const html = renderViewer(await graph());
    const header = html.slice(html.indexOf('<header id="header">'), html.indexOf("</header>"));
    expect(header).toContain('<span id="request-tray" class="request-tray"></span>');
    expect(html.match(/<aside id="request-panel"/g)).toHaveLength(1);
    // A single "Agent" button (dec. 236): Drafts has no tab or count of its own in the navigation (its screen remains).
    expect(header).not.toContain('href="#/drafts"');
    expect(html).not.toContain('id="nav-drafts"');
    expect(html).toContain('<div id="drafts" class="page hidden"></div>');
    // No screen carries its own panel.
    expect(html).not.toMatch(/id="(es|sa)-panel"|id="(es|sa)-bandeja"/);
    const requestItem = html.indexOf("window.requestBrain = {");
    expect(requestItem).toBeGreaterThan(0);
    for (const p of ["window.specsBrain = {", "window.brainUnassigned = {"]) expect(html.indexOf(p)).toBeGreaterThan(requestItem);
  });

  it("the 3D Map's left panel folds with an accessible button, before the panel in focus order", async () => {
    const html = renderViewer(await graph());
    const btn = /<button type="button" id="m3-left-btn"[^>]*>/.exec(html)![0];
    expect(btn).toContain('aria-controls="m3-left"');
    expect(btn).toContain('aria-expanded="true"');
    expect(btn).toContain("aria-keyshortcuts=");
    // The button goes before the panel: with Tab you reach the button (which makes it peek) and from there inside the panel.
    expect(html.indexOf('id="m3-left-btn"')).toBeLessThan(html.indexOf('<aside id="m3-left"'));
    expect(html).toContain('localStorage.getItem("flowbrain-m3-left")');
    expect(html).toMatch(/prefers-reduced-motion: reduce\) \{ #app\.left-folded \.m3-left/);
  });

  it("the 3D Map carries the core's full traceability, and with the page data builds an endpoint's chain", async () => {
    const html = renderViewer(await graph());
    expect(html).toContain("function flowNetwork(d)");
    expect(html).toContain("function traceability(network, origin, limit)");
    expect(html).toContain("Mostrar trazabilidad completa");
    expect(html).toContain("Salir de la trazabilidad");
    // The same as the viewer does with its data: the network comes from nodes, edges and cards as the page embeds them.
    const d = data(html) as unknown as { nodes: Array<{ id: string; t: string; n: string }>; edges: Array<{ s: string; h: string; v: string; ev: string; p: string | null }> };
    const net = flowNetwork({ nodes: d.nodes.map((n) => ({ id: n.id, type: n.t, c: 0, name: n.n })), edges: d.edges });
    const ep = d.nodes.find((n) => n.t === "endpoint" && d.edges.some((e) => e.s === n.id && (e.v === "reads_from" || e.v === "writes_to")))!;
    const t = traceability(net, ep.id)!;
    expect(t.nodes.some((n) => n.type === "table" && n.side === "down")).toBe(true);
    expect(t.edges.every((a) => !a.crosses)).toBe(true);
  });

  it("it escapes names that could close the script", async () => {
    const g = await graph();
    const bad = { ...g, nodes: g.nodes.map((n, i) => (i === 0 ? { ...n, name: "</script><script>alert(1)</script><!--" } : n)) };
    const html = renderViewer(bad);
    expect(html.match(/<\/script>/g)).toHaveLength(23);
    expect(data(html).nodes[0]!.n).toBe("</script><script>alert(1)</script><!--");
  });
});
