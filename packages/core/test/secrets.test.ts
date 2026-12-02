import { describe, expect, it } from "vitest";
import { secretsNotice, findSecrets, cleanUrl, maskSecrets } from "../src/secrets.js";

// The test secrets are assembled in parts: so this file has no literal one that a scanner would flag.
const AWS = "AKIA" + "IOSFODNN7EXAMPLE";
const GHP = "ghp_" + "a1B2c3D4e5F6g7H8i9J0k1L2m3N4o5P6q7R8";
const GITHUB_PAT = "github_pat_" + "11ABCDEFG0123456789abc_" + "abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456";
const SK = "sk-" + "proj-Ab3dEf6hIj9kLm2nOp5qRs8tUv";
const STRIPE = "sk_" + "live_51HxYzAbCdEfGhIjKlMnOp";
const SLACK = "xoxb-" + "123456789012-1234567890123-AbCdEfGhIjKlMnOpQrStUvWx";
const JWT = "eyJ" + "hbGciOiJIUzI1NiJ9.eyJ" + "zdWIiOiIxMjM0NTY3ODkwIn0.dozjgNryP4J3jVmNHl0w5N_XgL0n3I9PlFUP0THsR8U";
const PEM = "-----BEGIN " + "RSA PRIVATE KEY-----\nMIIEpAIBAAKCAQEA1234567890abcdef\nQWERTYUIOPasdfghjkl\n-----END RSA PRIVATE KEY-----";

describe("cleanUrl", () => {
  it("removes user:password, query string and fragment from an absolute URL", () => {
    expect(cleanUrl("https://user:pass@api.example.com/v1/items?api_key=abc123&page=2#frag")).toBe("https://api.example.com/v1/items");
    expect(cleanUrl("postgres://admin:s3cr3t@db.internal:5432/app")).toBe("postgres://db.internal:5432/app");
    expect(cleanUrl("//cdn.example.com/x.js?v=1")).toBe("//cdn.example.com/x.js");
    expect(cleanUrl("https://api.example.com")).toBe("https://api.example.com");
  });

  it("does not break relative paths, templates or URLs without a scheme", () => {
    expect(cleanUrl("/users/{id}/orders")).toBe("/users/{id}/orders");
    expect(cleanUrl("/users/:id?expand=1")).toBe("/users/:id");
    expect(cleanUrl("${API_URL}/items/${id}")).toBe("${API_URL}/items/${id}");
    expect(cleanUrl("${API_URL}/items?token=${t}")).toBe("${API_URL}/items");
    // The `?` inside the template is part of it, not a query string.
    expect(cleanUrl("${base}/items${qs ? `?${qs}` : \"\"}")).toBe("${base}/items${qs ? `?${qs}` : \"\"}");
    expect(cleanUrl("api.example.com/v1?x=1")).toBe("api.example.com/v1");
    expect(cleanUrl("/users/#{id}")).toBe("/users/#{id}");
    expect(cleanUrl("https://${user}:${pass}@${HOST}/x")).toBe("https://${HOST}/x");
  });
});

describe("findSecrets", () => {
  const types = (t: string) => findSecrets(t).map((h) => h.type);

  it("detects each pattern, with the masked sample and the position", () => {
    const cases: Array<[string, string]> = [
      [`const u = "https://bob:hunter22@api.example.com/x";`, "credentials_in_url"],
      [`DATABASE_URL = "postgres://u:p4ss@db:5432/app"`, "connection_string"],
      [`fetch("https://api.example.com/x?api_key=Zx9Yw8Vu7Ts6")`, "token_in_url"],
      [`fetch("/x?a=1&token=abcdef123456")`, "token_in_url"],
      [`const k = "${AWS}";`, "aws_key"],
      [`const t = '${GHP}';`, "token_github"],
      [`const t = '${GITHUB_PAT}';`, "token_github"],
      [`OPENAI_KEY="${SK}"`, "api_key"],
      [`stripe("${STRIPE}")`, "stripe_key"],
      [`slack("${SLACK}")`, "token_slack"],
      [`auth = "Bearer ${JWT}"`, "jwt"],
      [`const pem = \`${PEM}\`;`, "private_key"],
    ];
    for (const [text, type] of cases) {
      const hs = findSecrets(text);
      expect(hs.map((h) => h.type), text).toEqual([type]);
      expect(hs[0]!.sample).toMatch(/^.{4}…$/u);
      expect(text.slice(hs[0]!.position).startsWith(hs[0]!.sample.replace("…", ""))).toBe(true);
    }
  });

  it("finds the escaped slash of a JSON and the `&amp;` of an HTML", () => {
    expect(types(`{"u":"https:\\/\\/bob:hunter22@api.example.com\\/x"}`)).toEqual(["credentials_in_url"]);
    expect(types(`<a href="/x?a=1&amp;access_token=abcdef123456">`)).toEqual(["token_in_url"]);
  });

  it("does not flag what is not a secret", () => {
    const clean = [
      "e7d381b0c2f4a9d8e1b6c3a5f7d9e2b4c6a8f0d1", // hash git de 40 hex
      "550e8400-e29b-41d4-a716-446655440000", // UUID
      '<div class="task-sk-list-container-with-a-long-name">',
      "const cls = 'my-sk-abcdefghijklmnopqrstuvwxyz';",
      "sk-this-is-a-very-long-css-class-name", // without mixing in a key
      'const x = "eyJhbGciOiJIUzI1NiJ9";', // un eyJ suelto
      "https://api.example.com/v1/items?page=2&limit=50",
      "fetch(`/x?token=${token}`)",
      "fetch('/x?api_key=' + key)",
      "postgres://${DB_USER}:${DB_PASS}@db/app",
      "ssh://git@github.com/org/repo.git",
      "git@github.com:org/repo.git",
      "mailto:someone@example.com",
      "AKIAEXAMPLE", // corto
      "ghp_short",
    ];
    for (const t of clean) expect(findSecrets(t), t).toEqual([]);
  });
});

describe("maskSecrets", () => {
  it("replaces each secret with its mark and leaves the rest the same", () => {
    const text = `a "https://bob:hunter22@api.example.com/x" b ${AWS} c ${JWT} d`;
    const masked = maskSecrets(text);
    expect(masked).toBe("a \"https://[secreto oculto: credentials_in_url]@api.example.com/x\" b [secreto oculto: aws_key] c [secreto oculto: jwt] d");
    expect(masked).not.toContain("hunter22");
    expect(maskSecrets("nada que tapar")).toBe("nada que tapar");
  });

  it("the notice says how many and of which type, never the value", () => {
    const hs = findSecrets(`${AWS} ${GHP} ${AWS}`);
    const a = secretsNotice(hs, "x.json");
    expect(a).toMatch(/^3 possible secrets hidden in x\.json \(aws_key, token_github\)/);
    expect(a).not.toContain(AWS);
  });
});
