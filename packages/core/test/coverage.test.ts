import { describe, expect, it } from "vitest";
import { readChecks } from "../src/index.js";

describe("controls (checks.yaml)", () => {
  it("reads the four types and says which are malformed", () => {
    const r = readChecks(
      [
        "controls:",
        '  - { type: endpoint, method: post, path: "/api/login" }',
        '  - { type: screen, path: "/login" }',
        '  - { type: call, file: "src/api.ts", method: GET, path: "/orders" }',
        '  - { type: trace, endpoint: "POST /api/login", table: "user", note: "actualiza el token" }',
        '  - { type: trace, endpoint: "login", table: "user" }',
        "  - { type: otra }",
      ].join("\n"),
    );
    expect(r.controls.map((c) => c.type)).toEqual(["endpoint", "screen", "call", "trace"]);
    expect(r.controls[0]).toEqual({ type: "endpoint", method: "POST", path: "/api/login" });
    expect(r.malformed).toHaveLength(2);
    expect(readChecks("controls: [").malformed[0]).toContain("invalid YAML");
  });
});
