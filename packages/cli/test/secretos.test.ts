import { mkdir, mkdtemp, readdir, readFile, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { ejecutar } from "../src/main.js";

/**
 * De punta a punta: un repo con una URL con credenciales y token en el query string, y un token de GitHub escrito en
 * la ruta de una llamada. Ni el índice (`_build/`) ni el visor (`flowbrain.html`) los llevan en claro, y queda aviso.
 */
// Armados por partes: este archivo no tiene ningún secreto literal.
const CLAVE = "hunter" + "22xyz";
const TOKEN_QUERY = "Zx9Yw8" + "Vu7Ts6Qr5";
const GHP = "ghp_" + "a1B2c3D4e5F6g7H8i9J0k1L2m3N4o5P6q7R8";

let dir: string, reg: string;
const w = async (ruta: string, lineas: string[]) => {
  await mkdir(dirname(join(dir, ruta)), { recursive: true });
  await writeFile(join(dir, ruta), lineas.join("\n") + "\n");
};

async function todos(d: string): Promise<string[]> {
  const out: string[] = [];
  for (const n of await readdir(d).catch(() => [] as string[])) {
    const p = join(d, n);
    if ((await stat(p)).isDirectory()) out.push(...(await todos(p)));
    else out.push(p);
  }
  return out;
}

beforeAll(async () => {
  dir = await mkdtemp(join(tmpdir(), "brain-secretos-"));
  reg = join(dir, "registro");
  await mkdir(reg, { recursive: true });
  await w("repos/tienda/package.json", ['{ "name": "tienda", "dependencies": { "react": "19" } }']);
  await w("repos/tienda/src/api.ts", [
    "export async function cobrar(): Promise<unknown> {",
    `  const r = await fetch("https://bob:${CLAVE}@api.pagos.example.com/v1/cobros?api_key=${TOKEN_QUERY}&page=2", { method: "POST" });`,
    "  return r.json();",
    "}",
    "export async function avisar(): Promise<void> {",
    `  await fetch("https://hooks.example.com/t/${GHP}", { method: "POST" });`,
    "}",
  ]);
  await writeFile(join(reg, "flowbrain.yaml"), ["version: 1", "cerebros:", "  - nombre: tienda", "    repos: [{ ruta: ../repos/tienda }]", ""].join("\n"));
});
afterAll(() => rm(dir, { recursive: true, force: true }));

describe("secretos en el índice y en el visor", () => {
  it("brains apply no escribe ningún secreto en claro y avisa por stderr cuántos tapó, sin el valor", async () => {
    const r = await ejecutar(["brains", "apply", "--root", reg], {}, dir);
    expect(r.codigo).toBe(0);
    const escritos = await todos(join(reg, "tienda"));
    const build = escritos.filter((p) => p.includes("/_build/") && p.endsWith(".json"));
    expect(build.length).toBeGreaterThan(0);
    const html = await readFile(join(reg, "flowbrain.html"), "utf8");
    for (const texto of [...(await Promise.all(escritos.map((p) => readFile(p, "utf8")))), html, r.stdout, r.stderr]) {
      expect(texto).not.toContain(CLAVE);
      expect(texto).not.toContain(TOKEN_QUERY);
      expect(texto).not.toContain(GHP);
    }
    // La URL con credenciales se guarda limpia (esquema, host y ruta) y el token de la ruta queda tapado.
    const extraccion = await readFile(join(reg, "tienda/_build/extraction/repo-tienda.json"), "utf8");
    expect(extraccion).toContain("api.pagos.example.com");
    expect(extraccion).toContain("[secreto oculto: token_github]");
    // El aviso: en stderr y en el listado del repo (lo lee coverage).
    expect(r.stderr).toMatch(/possible secrets? hidden in .*_build\/.*\(.*token_github.*\)/);
    const listado = JSON.parse(await readFile(join(reg, "tienda/_build/listing/repo-tienda.json"), "utf8")) as { avisos: string[] };
    expect(listado.avisos.some((a) => /possible secrets? hidden in/.test(a))).toBe(true);
    const cov = JSON.parse((await ejecutar(["coverage", "--root", join(reg, "tienda")], {}, dir)).stdout) as { avisos: string[] };
    expect(cov.avisos.some((a) => /possible secrets? hidden in/.test(a))).toBe(true);
  });

  it("flowbrain index manda el aviso a stderr", async () => {
    const r = await ejecutar(["index", join(dir, "repos/tienda"), "--root", join(reg, "tienda")], {}, dir);
    expect(r.codigo).toBe(0);
    expect(r.stderr).toMatch(/possible secrets? hidden in/);
    expect(r.stderr + r.stdout).not.toContain(GHP);
  });

  it("un secreto escrito a mano en una página tampoco llega al visor: se tapa y se avisa", async () => {
    const AWS = "AKIA" + "IOSFODNN7EXAMPLE";
    const pagina = join(reg, "tienda/technology/svc-tienda.md");
    const texto = await readFile(pagina, "utf8");
    // En el resumen del frontmatter, que el visor muestra.
    await writeFile(pagina, texto.replace(/^resumen: .*$/m, `resumen: "Atiende la tienda. Clave ${AWS}"`));
    expect(await readFile(pagina, "utf8")).toContain(AWS);
    await ejecutar(["compile", "--root", join(reg, "tienda")], {}, dir);
    const r = await ejecutar(["brains", "viewer", "--root", reg], {}, dir);
    expect(r.codigo).toBe(0);
    const html = await readFile(join(reg, "flowbrain.html"), "utf8");
    expect(html).not.toContain(AWS);
    expect(html).toContain("[secreto oculto: clave_aws]");
    expect(await readFile(join(reg, "tienda/_build/viewer.html"), "utf8")).not.toContain(AWS);
    expect(r.stderr).toMatch(/possible secrets? hidden in flowbrain\.html \(clave_aws\)/);
    expect(r.stderr).not.toContain(AWS);
  });
});
