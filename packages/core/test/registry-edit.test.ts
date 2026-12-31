import { describe, expect, it } from "vitest";
import { confirmConnection, externalOf, interpretRegistry, markExternal, noteRegistryQuestion, SAID, saysExternal } from "../src/index.js";

/**
 * `flowbrain.yaml` edited by code (dec. 328): what a person answers to a connection question is written by FlowBrain,
 * keeping what the file already had.
 */
const base = ["version: 1", "# who talks to whom", "brains:", "  - name: web", "    repos: [{ path: ../web }]   # the shop", "  - name: api", "    repos: [{ path: ../api }]", ""].join("\n");
const answer = { from: "web/svc-web", toward: "api/svc-api", by: "API_URL", evidence: "confirmed by a person: yes" };

describe("confirmConnection", () => {
  it("declares it with origin person, switches the communication on and keeps comments and layout", () => {
    const out = confirmConnection(base, answer);
    expect(out).toBe(
      base +
        ["connections:", "  - from: web/svc-web", "    toward: api/svc-api", "    by: API_URL", "    origin: person", "    evidence:", '      - "confirmed by a person: yes"', "communication:", "  - between: [web, api]", "    active: true", ""].join("\n"),
    );
    const r = interpretRegistry(out, "/x");
    expect(r.connections).toMatchObject([{ from: { brain: "web", svc: "svc-web" }, toward: { brain: "api", svc: "svc-api" }, by: "API_URL", origin: "person" }]);
    expect(r.connected("web", "api")).toBe(true);
  });

  it("updates the one a model declared for that caller and base, and a communication that was off", () => {
    const withModel = base + ["communication:", "  - between: [api, web]", "    active: false", "connections:", "  - from: web/svc-web", "    toward: api/svc-old", "    by: API_URL", "    origin: model", "    evidence:", '      - "web/.env.example#L3"', "  - from: web/svc-web", "    toward: api/svc-api", "    by: OTHER_URL", ""].join("\n");
    const r = interpretRegistry(confirmConnection(withModel, answer), "/x");
    expect(r.connections.map((c) => [c.toward.svc, c.by, c.origin, c.evidence])).toEqual([
      ["svc-api", "API_URL", "person", ["web/.env.example#L3", "confirmed by a person: yes"]],
      ["svc-api", "OTHER_URL", "person", []],
    ]);
    expect(r.connected("web", "api")).toBe(true);
  });

  it("settles the notes of questions: that name that base, keeps the others, the line endings and the list style", () => {
    const flat = ["version: 1", "brains:", "- name: web", "  repos:", "  - path: ../web", "- name: api", "  repos:", "  - path: ../api", "questions:", '- "API_URL: which system serves it?"', '- "Should web and api be one brain?"', ""].join("\r\n");
    const out = confirmConnection(flat, answer);
    expect(out).toContain("\r\n");
    expect(out.replace(/\r\n/g, "\n")).not.toContain("\r");
    expect(out).not.toContain("API_URL: which system");
    expect(out).toContain("Should web and api be one brain?");
    // A file whose lists are not indented stays valid: no line goes back to another depth.
    const r = interpretRegistry(out, "/x");
    expect(r.brains.map((b) => b.name)).toEqual(["web", "api"]);
    expect(r.connections).toHaveLength(1);
    // With every note settled, the empty key goes away.
    expect(confirmConnection(base + ["questions:", '  - "API_URL?"', ""].join("\n"), answer)).not.toContain("questions:");
  });

  it("an invalid file is refused before touching it", () => {
    expect(() => confirmConnection("version: 1\nbrains: [", answer)).toThrow(/invalid YAML/);
  });
});

describe("noteRegistryQuestion", () => {
  const key = "web/svc-web · ${API_URL} — a person said: ";
  it("adds the note, replaces the one with the same key and removes it", () => {
    const one = noteRegistryQuestion(base, key, `${key}an external gateway`);
    expect(one).toBe(base + ["questions:", '  - "web/svc-web · ${API_URL} — a person said: an external gateway"', ""].join("\n"));
    const two = noteRegistryQuestion(one, key, `${key}the bank's API`);
    expect(two).toContain("the bank's API");
    expect(two).not.toContain("external gateway");
    expect(noteRegistryQuestion(two, key, null)).toBe(base);
    // Nothing to remove: the text comes back as it was.
    expect(noteRegistryQuestion(base, key, null)).toBe(base);
    expect(() => interpretRegistry(two, "/x")).not.toThrow();
  });
});

describe("services outside the project (dec. 374)", () => {
  const key = "web/svc-web · PAY_URL" + SAID, x = { of: "web/svc-web", by: "PAY_URL", saidKey: key };
  const of = (text: string, base: string, path: string | null = "/pay") => externalOf(interpretRegistry(text, "/x").external, "web", "svc-web", { base, path });

  it("declares it, changes what it is and takes it back leaving the file as it was", () => {
    const out = markExternal(base, { ...x, note: "the payment provider" });
    expect(of(out, "${env:PAY_URL}")).toMatchObject({ note: "the payment provider", origin: "person" });
    expect(of(out, "${env:API_URL}")).toBeNull();
    expect(markExternal(out, { ...x, note: "the payment provider" })).toBe(out);
    expect(of(markExternal(out, { ...x, note: null }), "PAY_URL")).toMatchObject({ note: null });
    expect(markExternal(out, { ...x, note: undefined })).toBe(base);
    expect(markExternal(base, { ...x, note: undefined })).toBe(base);
  });

  it("an answer already given counts by itself, for that exact base; taking it back asks again", () => {
    const answered = noteRegistryQuestion(base, key, key + "Un proveedor externo de pagos");
    expect(of(answered, "PAY_URL")).toMatchObject({ note: "Un proveedor externo de pagos", origin: "answer" });
    expect(of(answered, "${env:PAY_URL}")).toBeNull();
    expect(interpretRegistry(markExternal(answered, { ...x, note: undefined }), "/x").said).toEqual([]);
  });

  it("only an answer that says so in as many words is external", () => {
    for (const s of ["Servicio de imágenes externo, fuera del proyecto, que sigue en uso", "Portal externo de Macrosistemas, fuera de este proyecto", "a third-party provider", "it is outside the project"]) expect([s, saysExternal(s)]).toEqual([s, true]);
    for (const s of ["no es externo", "¿es externo?", "creo que es externo", "va al back", "it is not a third-party service"]) expect([s, saysExternal(s)]).toEqual([s, false]);
  });

  it("confirming that it goes to a brain removes the declaration", () => {
    const out = markExternal(base, { of: "web/svc-web", by: "API_URL", note: "x", saidKey: "web/svc-web · API_URL" + SAID });
    expect(interpretRegistry(confirmConnection(out, answer), "/x").external).toEqual([]);
  });
});
