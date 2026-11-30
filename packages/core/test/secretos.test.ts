import { describe, expect, it } from "vitest";
import { avisoSecretos, buscarSecretos, limpiarUrl, taparSecretos } from "../src/secretos.js";

// Los secretos de prueba se arman por partes: así este archivo no tiene ninguno literal que un escáner marque.
const AWS = "AKIA" + "IOSFODNN7EXAMPLE";
const GHP = "ghp_" + "a1B2c3D4e5F6g7H8i9J0k1L2m3N4o5P6q7R8";
const GITHUB_PAT = "github_pat_" + "11ABCDEFG0123456789abc_" + "abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456";
const SK = "sk-" + "proj-Ab3dEf6hIj9kLm2nOp5qRs8tUv";
const STRIPE = "sk_" + "live_51HxYzAbCdEfGhIjKlMnOp";
const SLACK = "xoxb-" + "123456789012-1234567890123-AbCdEfGhIjKlMnOpQrStUvWx";
const JWT = "eyJ" + "hbGciOiJIUzI1NiJ9.eyJ" + "zdWIiOiIxMjM0NTY3ODkwIn0.dozjgNryP4J3jVmNHl0w5N_XgL0n3I9PlFUP0THsR8U";
const PEM = "-----BEGIN " + "RSA PRIVATE KEY-----\nMIIEpAIBAAKCAQEA1234567890abcdef\nQWERTYUIOPasdfghjkl\n-----END RSA PRIVATE KEY-----";

describe("limpiarUrl", () => {
  it("saca usuario:clave, query string y fragmento de una URL absoluta", () => {
    expect(limpiarUrl("https://user:pass@api.example.com/v1/items?api_key=abc123&page=2#frag")).toBe("https://api.example.com/v1/items");
    expect(limpiarUrl("postgres://admin:s3cr3t@db.internal:5432/app")).toBe("postgres://db.internal:5432/app");
    expect(limpiarUrl("//cdn.example.com/x.js?v=1")).toBe("//cdn.example.com/x.js");
    expect(limpiarUrl("https://api.example.com")).toBe("https://api.example.com");
  });

  it("no rompe rutas relativas, plantillas ni URLs sin esquema", () => {
    expect(limpiarUrl("/users/{id}/orders")).toBe("/users/{id}/orders");
    expect(limpiarUrl("/users/:id?expand=1")).toBe("/users/:id");
    expect(limpiarUrl("${API_URL}/items/${id}")).toBe("${API_URL}/items/${id}");
    expect(limpiarUrl("${API_URL}/items?token=${t}")).toBe("${API_URL}/items");
    // El `?` dentro de la plantilla es parte de ella, no un query string.
    expect(limpiarUrl("${base}/items${qs ? `?${qs}` : \"\"}")).toBe("${base}/items${qs ? `?${qs}` : \"\"}");
    expect(limpiarUrl("api.example.com/v1?x=1")).toBe("api.example.com/v1");
    expect(limpiarUrl("/users/#{id}")).toBe("/users/#{id}");
    expect(limpiarUrl("https://${user}:${pass}@${HOST}/x")).toBe("https://${HOST}/x");
  });
});

describe("buscarSecretos", () => {
  const tipos = (t: string) => buscarSecretos(t).map((h) => h.tipo);

  it("detecta cada patrón, con la muestra enmascarada y la posición", () => {
    const casos: Array<[string, string]> = [
      [`const u = "https://bob:hunter22@api.example.com/x";`, "credenciales_en_url"],
      [`DATABASE_URL = "postgres://u:p4ss@db:5432/app"`, "cadena_de_conexion"],
      [`fetch("https://api.example.com/x?api_key=Zx9Yw8Vu7Ts6")`, "token_en_url"],
      [`fetch("/x?a=1&token=abcdef123456")`, "token_en_url"],
      [`const k = "${AWS}";`, "clave_aws"],
      [`const t = '${GHP}';`, "token_github"],
      [`const t = '${GITHUB_PAT}';`, "token_github"],
      [`OPENAI_KEY="${SK}"`, "clave_api"],
      [`stripe("${STRIPE}")`, "clave_stripe"],
      [`slack("${SLACK}")`, "token_slack"],
      [`auth = "Bearer ${JWT}"`, "jwt"],
      [`const pem = \`${PEM}\`;`, "clave_privada"],
    ];
    for (const [texto, tipo] of casos) {
      const hs = buscarSecretos(texto);
      expect(hs.map((h) => h.tipo), texto).toEqual([tipo]);
      expect(hs[0]!.muestra).toMatch(/^.{4}…$/u);
      expect(texto.slice(hs[0]!.posicion).startsWith(hs[0]!.muestra.replace("…", ""))).toBe(true);
    }
  });

  it("encuentra la barra escapada de un JSON y el `&amp;` de un HTML", () => {
    expect(tipos(`{"u":"https:\\/\\/bob:hunter22@api.example.com\\/x"}`)).toEqual(["credenciales_en_url"]);
    expect(tipos(`<a href="/x?a=1&amp;access_token=abcdef123456">`)).toEqual(["token_en_url"]);
  });

  it("no marca lo que no es un secreto", () => {
    const limpios = [
      "e7d381b0c2f4a9d8e1b6c3a5f7d9e2b4c6a8f0d1", // hash git de 40 hex
      "550e8400-e29b-41d4-a716-446655440000", // UUID
      '<div class="task-sk-list-container-with-a-long-name">',
      "const cls = 'my-sk-abcdefghijklmnopqrstuvwxyz';",
      "sk-this-is-a-very-long-css-class-name", // sin la mezcla de una clave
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
    for (const t of limpios) expect(buscarSecretos(t), t).toEqual([]);
  });
});

describe("taparSecretos", () => {
  it("reemplaza cada secreto por su marca y deja el resto igual", () => {
    const texto = `a "https://bob:hunter22@api.example.com/x" b ${AWS} c ${JWT} d`;
    const tapado = taparSecretos(texto);
    expect(tapado).toBe("a \"https://[secreto oculto: credenciales_en_url]@api.example.com/x\" b [secreto oculto: clave_aws] c [secreto oculto: jwt] d");
    expect(tapado).not.toContain("hunter22");
    expect(taparSecretos("nada que tapar")).toBe("nada que tapar");
  });

  it("el aviso dice cuántos y de qué tipo, nunca el valor", () => {
    const hs = buscarSecretos(`${AWS} ${GHP} ${AWS}`);
    const a = avisoSecretos(hs, "x.json");
    expect(a).toMatch(/^3 possible secrets hidden in x\.json \(clave_aws, token_github\)/);
    expect(a).not.toContain(AWS);
  });
});
