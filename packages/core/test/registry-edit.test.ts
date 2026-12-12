import { describe, expect, it } from "vitest";
import { confirmConnection, interpretRegistry, noteRegistryQuestion } from "../src/index.js";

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
