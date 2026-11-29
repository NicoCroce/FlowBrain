import { mkdtempSync, mkdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { describe, expect, it } from "vitest";
import { completarAccesosAprendidos } from "../src/accesos-aprendidos.js";
import { esArchivoDeTest } from "../src/indexar.js";
import { extraccionVacia, type RepoFuente } from "../src/tipos.js";

function repo(archivos: Record<string, string>): RepoFuente {
  const raiz = mkdtempSync(join(tmpdir(), "fb-accesos-"));
  for (const [ruta, txt] of Object.entries(archivos)) {
    mkdirSync(dirname(join(raiz, ruta)), { recursive: true });
    writeFileSync(join(raiz, ruta), txt);
  }
  return { raiz, archivos: Object.keys(archivos).sort(), paquetes: [""] };
}

describe("accesos a tablas aprendidos del propio índice", () => {
  const r = repo({
    "src/users.repo.ts": [
      "export class UsersRepo {",
      "  async get(id) {",
      "    return UserModel.findOne({ where: { id } });", // L3: lo vio el extractor
      "  }",
      "  async validate(mail) {",
      "    const u = await UserModel.findOne<UserModel>({", // L6: con argumento de tipo, el extractor no lo vio
      "      where: { email: mail },",
      "      include: [{ model: CompaniesModel, attributes: ['logo'] }],", // L8: el join sí
      "    });",
      "  }",
      "  async all() {",
      "    return UserModel",
      "      .findOne();", // L12-13: partida en dos líneas
      "  }",
      "  async save(u) {",
      "    await UserModel.update({ clave: u.clave }, { where: { id: u.id } });", // L16: lo vio
      "  }",
      "  async borrar(id) {",
      "    await UserModel.destroy({ where: { id } });", // L19: destroy nunca se vio: no se sabe qué significa
      "  }",
      "  async otra() {",
      "    return this.db.query('select 1');", // receptor visto una sola vez con una tabla: no se aprende
      "  }",
      "}",
    ].join("\n"),
    "src/profile.repo.ts": "export const perfil = (id) => UserModel.findByPk<UserModel>(id);\nexport const x = () => db.query('select 2');\n",
    "src/users.repo.spec.ts": "UserModel.findOne<UserModel>({});\n",
  });
  const x = () => {
    const e = extraccionVacia("test");
    e.tablas.push(
      { paquete: "", archivo: "src/users.repo.ts", linea: 3, modelo: "Usuarios", verbo: "lee_de", columnas: ["id"] },
      { paquete: "", archivo: "src/users.repo.ts", linea: 8, modelo: "Propietarios", verbo: "lee_de", columnas: ["logo"] },
      { paquete: "", archivo: "src/users.repo.ts", linea: 16, modelo: "Usuarios", verbo: "escribe_en", columnas: ["clave", "id"] },
      { paquete: "", archivo: "src/users.repo.ts", linea: 22, modelo: "Otra", verbo: "lee_de" },
      { paquete: "", archivo: "src/profile.repo.ts", linea: 1, modelo: "Perfiles", verbo: "lee_de" },
    );
    return e;
  };

  it("suma las llamadas iguales que el patrón no vio (argumento de tipo, partidas en líneas), sin columnas, y nada en tests", () => {
    const e = x();
    // Sin el acceso de profile.repo (UserModel → Perfiles), UserModel va siempre a Usuarios. `destroy` y `findAll` nunca
    // se vieron como acceso: no se sabe si leen o escriben, y no se suman.
    e.tablas = e.tablas.filter((t) => t.modelo !== "Perfiles");
    const r1 = completarAccesosAprendidos(r, e, [], esArchivoDeTest);
    expect(r1.receptores).toEqual({ UserModel: "Usuarios" });
    const nuevos = e.tablas.slice(4).map((t) => `${t.archivo}#L${t.linea} ${t.verbo} ${t.modelo}${t.columnas ? " +cols" : ""}`);
    expect(nuevos).toEqual(["src/users.repo.ts#L6 lee_de Usuarios", "src/users.repo.ts#L12 lee_de Usuarios"]);
    expect(r1.sumados).toBe(2);
  });

  it("no aprende un receptor que va a más de una tabla, y no vuelve a sumar lo que un extractor quitó", () => {
    const e = x();
    // UserModel aparece con Usuarios y con Perfiles: ambiguo, no se suma nada.
    expect(completarAccesosAprendidos(r, e, [], esArchivoDeTest).sumados).toBe(0);
    const e2 = x();
    e2.tablas = e2.tablas.filter((t) => t.modelo !== "Perfiles");
    expect(completarAccesosAprendidos(r, e2, [{ archivo: "src/users.repo.ts", linea: 6 }], esArchivoDeTest).sumados).toBe(1);
  });
});
