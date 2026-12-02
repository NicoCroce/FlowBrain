import { mkdtempSync, mkdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { describe, expect, it } from "vitest";
import { completeLearnedAccesses } from "../src/learned-accesses.js";
import { isTestFile } from "../src/indexing.js";
import { emptyExtraction, type SourceRepo } from "../src/types.js";

function repo(files: Record<string, string>): SourceRepo {
  const root = mkdtempSync(join(tmpdir(), "fb-accesos-"));
  for (const [path, txt] of Object.entries(files)) {
    mkdirSync(dirname(join(root, path)), { recursive: true });
    writeFileSync(join(root, path), txt);
  }
  return { root, files: Object.keys(files).sort(), packages: [""] };
}

describe("table accesses learned from the index itself", () => {
  const r = repo({
    "src/users.repo.ts": [
      "export class UsersRepo {",
      "  async get(id) {",
      "    return UserModel.findOne({ where: { id } });", // L3: lo vio el extractor
      "  }",
      "  async validate(mail) {",
      "    const u = await UserModel.findOne<UserModel>({", // L6: con argumento de tipo, el extractor no lo vio
      "      where: { email: mail },",
      "      include: [{ model: CompaniesModel, attributes: ['logo'] }],", // L8: the join does
      "    });",
      "  }",
      "  async all() {",
      "    return UserModel",
      "      .findOne();", // L12-13: split across two lines
      "  }",
      "  async save(u) {",
      "    await UserModel.update({ key: u.clave }, { where: { id: u.id } });", // L16: lo vio
      "  }",
      "  async borrar(id) {",
      "    await UserModel.destroy({ where: { id } });", // L19: destroy was never seen: its meaning is unknown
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
    const e = emptyExtraction("test");
    e.tables.push(
      { package: "", file: "src/users.repo.ts", line: 3, model: "Usuarios", verb: "reads_from", columns: ["id"] },
      { package: "", file: "src/users.repo.ts", line: 8, model: "Propietarios", verb: "reads_from", columns: ["logo"] },
      { package: "", file: "src/users.repo.ts", line: 16, model: "Usuarios", verb: "writes_to", columns: ["clave", "id"] },
      { package: "", file: "src/users.repo.ts", line: 22, model: "Otra", verb: "reads_from" },
      { package: "", file: "src/profile.repo.ts", line: 1, model: "Perfiles", verb: "reads_from" },
    );
    return e;
  };

  it("adds the same calls the pattern did not see (type argument, split across lines), without columns, and nothing in tests", () => {
    const e = x();
    // Without profile.repo's access (UserModel → Perfiles), UserModel always goes to Usuarios. `destroy` and `findAll`
    // were never seen as access: it is unknown whether they read or write, and they are not added.
    e.tables = e.tables.filter((t) => t.model !== "Perfiles");
    const r1 = completeLearnedAccesses(r, e, [], isTestFile);
    expect(r1.receivers).toEqual({ UserModel: "Usuarios" });
    const fresh = e.tables.slice(4).map((t) => `${t.file}#L${t.line} ${t.verb} ${t.model}${t.columns ? " +cols" : ""}`);
    expect(fresh).toEqual(["src/users.repo.ts#L6 reads_from Usuarios", "src/users.repo.ts#L12 reads_from Usuarios"]);
    expect(r1.added).toBe(2);
  });

  it("does not learn a receiver that goes to more than one table, and does not add back what an extractor removed", () => {
    const e = x();
    // UserModel appears with Usuarios and with Perfiles: ambiguous, nothing is added.
    expect(completeLearnedAccesses(r, e, [], isTestFile).added).toBe(0);
    const e2 = x();
    e2.tables = e2.tables.filter((t) => t.model !== "Perfiles");
    expect(completeLearnedAccesses(r, e2, [{ file: "src/users.repo.ts", line: 6 }], isTestFile).added).toBe(1);
  });
});
