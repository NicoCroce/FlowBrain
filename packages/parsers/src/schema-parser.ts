import { readFileSync } from "node:fs";
import { join } from "node:path";
import { cmp, normalizeEol } from "@flowbrain/core";
import { applyOrm, type Applier } from "./orm-schema.js";
import { emptyExtraction, packageOf, type RawColumn, type Extraction, type Parser, type SourceRepo, type SchemaTable } from "./types.js";

/**
 * Database schema: tables, columns and foreign keys. It does not depend on the language: it looks for DDL (`CREATE
 * TABLE`, `ALTER TABLE`, `DROP TABLE`) in `.sql` files and inside the text of any code file (migrations often carry the
 * SQL in a string), and for models in `schema.prisma`. Statements are applied in path order, which with dated or
 * numbered migrations is chronological; the result is the final schema. It also reads Kysely types.
 */

const WITH_DDL = /\.(sql|php|tsx?|jsx?|mjs|cjs|mts|cts|py|rb|go|java|kt|cs|ex|exs)$/i;
const IS_PRISMA = /(^|\/)[^/]*\.prisma$/;
const HAS_DDL = /\b(CREATE|ALTER|DROP)\s+TABLE\b/i;
const IS_TS = /\.(d\.)?[cm]?ts$/;
const USES_KYSELY = /\bfrom\s+["']kysely["']/;
const ID = "[`\"\\[]?([A-Za-z_][\\w$]*)[`\"\\]]?";
const NAME = `(?:${ID}\\s*\\.\\s*)?${ID}`;
const clean = (s: string) => s.replace(/[`"[\]]/g, "").trim();
const list = (s: string) => s.split(",").map(clean).filter(Boolean);

/** Splits `a, b(c, d), e` at the zero-level commas. */
function parts(body: string): Array<{ text: string; pos: number }> {
  const out: Array<{ text: string; pos: number }> = [];
  let level = 0, fromCommit = 0;
  for (let i = 0; i <= body.length; i++) {
    const c = body[i];
    if (c === "(") level++;
    else if (c === ")") level--;
    if (i === body.length || (c === "," && level === 0)) {
      out.push({ text: body.slice(fromCommit, i), pos: fromCommit });
      fromCommit = i + 1;
    }
  }
  return out.filter((p) => p.text.trim() !== "");
}

/** Position of the parenthesis that closes the one at `open`; -1 if it does not close. */
function closing(text: string, opens: number): number {
  let level = 0;
  for (let i = opens; i < text.length; i++) {
    if (text[i] === "(") level++;
    else if (text[i] === ")" && --level === 0) return i;
  }
  return -1;
}

const FK = new RegExp(`FOREIGN\\s+KEY\\s*\\(([^)]*)\\)\\s*REFERENCES\\s+${NAME}\\s*\\(([^)]*)\\)`, "i");
const REF_IN_LINE = new RegExp(`\\bREFERENCES\\s+${NAME}\\s*\\(([^)]*)\\)`, "i");
const NOT_COLUMN = /^(CONSTRAINT|PRIMARY|FOREIGN|UNIQUE|KEY|INDEX|CHECK|FULLTEXT|SPATIAL|EXCLUDE|LIKE)\b/i;

function column(def: string): RawColumn | null {
  const m = new RegExp(`^\\s*${ID}\\s+(.+)$`, "s").exec(def);
  if (!m || NOT_COLUMN.test(def.trim())) return null;
  const rest = m[2]!.trim();
  const type = /^[A-Za-z_]+(?:\s+(?:VARYING|PRECISION|UNSIGNED|WITH(?:OUT)?\s+TIME\s+ZONE))*(?:\s*\([^)]*\))?(?:\s*\[\])?/i.exec(rest)?.[0] ?? rest.split(/\s+/)[0]!;
  return { name: m[1]!, type: type.replace(/\s+/g, " ").toLowerCase(), nullable: !/\bNOT\s+NULL\b|\bPRIMARY\s+KEY\b/i.test(rest), pk: /\bPRIMARY\s+KEY\b/i.test(rest) };
}

interface Status {
  /** The real schema: DDL, migrations, Prisma, Drizzle, Kysely. */
  tables: Map<string, SchemaTable>;
  /** Tables described by an ORM's models: they only complete those the real schema does not bring. */
  models: Map<string, SchemaTable>;
  /** Tables this repo creates or alters (DDL, migrations) or whose model somebody wrote: they are its own. */
  own: Set<string>;
  /** The file being read describes a database that already exists: what it declares does not become the repo's own. */
  copy: boolean;
}

/**
 * A dump (`mysqldump`, `pg_dump`, phpMyAdmin, HeidiSQL, Adminer, Navicat…) or the SQL of an introspection: the picture of a whole
 * database, not what this repo creates in it.
 */
const IS_DUMP = /^\s*(?:--|#|\/\*!?)[^\n]*\b(?:(?:MySQL|MariaDB|PostgreSQL|phpMyAdmin|SQLite)\b[^\n]*\bdump\b|Adminer\b|HeidiSQL\b|Navicat\b|Dumped (?:from|by)\b|Current sql file was generated after introspecting)/im;
/** Models that a tool wrote by reading the database (Django's `inspectdb`, sqlacodegen, sequelize-auto, Hibernate Tools, jOOQ…). */
const IS_GENERATED = /auto-?generated Django model module|\b(?:sqlacodegen|sequelize-auto|typeorm-model-generator|jOOQ|Hibernate Tools|MyBatis Generator|gorm\.io\/gen)\b/i;

function put(e: Status, t: SchemaTable, described = false) {
  e.tables.set(t.table, t);
  if (!e.copy && !described) e.own.add(t.table);
}

function drop(e: Status, table: string) {
  e.tables.delete(table);
  // The `DROP TABLE IF EXISTS` of a dump says nothing about who owns it.
  if (!e.copy) e.own.delete(table);
}

function applier(e: Status): Applier {
  return {
    create: (t, described) => put(e, { package: "", ...t }, described),
    add(table, cols, file, line) {
      const t = e.tables.get(table) ?? { package: "", table, file, line, columns: [], fks: [] };
      for (const c of cols) t.columns = [...t.columns.filter((x) => x.name !== c.name), c];
      put(e, t);
    },
    remove(table, columns) {
      const t = e.tables.get(table);
      if (t) t.columns = t.columns.filter((c) => !columns.includes(c.name));
    },
    delete: (table) => drop(e, table),
    model: (t) => {
      if (!e.models.has(t.table)) e.models.set(t.table, { package: "", ...t });
      if (!e.copy) e.own.add(t.table);
    },
  };
}

function applyDefinition(t: SchemaTable, def: string, file: string, line: number) {
  const fk = FK.exec(def);
  if (fk) {
    t.fks.push({ columns: list(fk[1]!), table: fk[3]!, refColumns: list(fk[4]!), file, line });
    return;
  }
  const pk = /^\s*(?:CONSTRAINT\s+\S+\s+)?PRIMARY\s+KEY\s*\(([^)]*)\)/i.exec(def);
  if (pk) {
    for (const c of list(pk[1]!)) {
      const col = t.columns.find((x) => x.name === c);
      if (col) { col.pk = true; col.nullable = false; }
    }
    return;
  }
  const col = column(def);
  if (!col) return;
  t.columns = t.columns.filter((x) => x.name !== col.name);
  t.columns.push(col);
  const ref = REF_IN_LINE.exec(def);
  if (ref) t.fks.push({ columns: [col.name], table: ref[2]!, refColumns: list(ref[3]!), file, line });
}

/**
 * The body of a migration's rollbacks (`down` in Doctrine, Laravel, TypeORM, Knex, Sequelize…), blanked out and keeping
 * the line breaks. They undo what `up` does: applying them left dropped tables or columns that no longer exist.
 */
const ROLLBACK = /\b(?:function\s+down\s*\(|(?:async\s+)?down\s*\([^)]*\)\s*(?::\s*[^{=;]+)?\{|down\s*[:=]\s*(?:async\s*)?(?:function\s*)?\([^)]*\)\s*(?:=>\s*)?\{|down\s*[:=]\s*(?:async\s+)?function\b)/g;
export function withoutRollback(text: string): string {
  let out = withoutRollbackByIndent(text);
  // `exports.down = (knex) => knex.schema.dropTable('x');`: an arrow without braces, up to the end of the statement.
  for (const m of out.matchAll(/\bdown\s*[:=]\s*(?:async\s*)?(?:\([^)]*\)|[A-Za-z_$][\w$]*)\s*=>\s*(?!\s*\{)/g)) {
    const fromCommit = m.index! + m[0].length;
    let level = 0, i = fromCommit;
    for (; i < out.length; i++) {
      const c = out[i]!;
      if (c === "(" || c === "{" || c === "[") level++;
      else if (c === ")" || c === "}" || c === "]") { if (--level < 0) break; }
      else if ((c === ";" || c === ",") && level === 0) break;
      else if (c === "\n" && level === 0 && /^\S/.test(out.slice(i + 1, i + 2))) break;
    }
    out = out.slice(0, fromCommit) + out.slice(fromCommit, i).replace(/[^\n]/g, " ") + out.slice(i);
  }
  text = out;
  for (let m = ROLLBACK.exec(text); m; m = ROLLBACK.exec(text)) {
    const opens = text.indexOf("{", m.index);
    if (opens < 0) continue;
    let level = 0, i = opens;
    for (; i < text.length; i++) {
      if (text[i] === "{") level++;
      else if (text[i] === "}" && --level === 0) break;
    }
    if (i >= text.length) continue;
    out = out.slice(0, opens + 1) + out.slice(opens + 1, i).replace(/[^\n]/g, " ") + out.slice(i);
    ROLLBACK.lastIndex = i;
  }
  return out;
}

/**
 * Ruby (`def down … end`) and Python (Alembic's `def downgrade():`): the body is what is more indented than the `def`.
 */
function withoutRollbackByIndent(text: string): string {
  if (!/^[ \t]*def\s+(down|downgrade)\b/m.test(text)) return text;
  const lines = text.split("\n");
  for (let i = 0; i < lines.length; i++) {
    const m = /^([ \t]*)def\s+(down|downgrade)\b/.exec(lines[i]!);
    if (!m) continue;
    const indent = m[1]!.length;
    for (let j = i + 1; j < lines.length; j++) {
      const l = lines[j]!;
      if (l.trim() && l.length - l.trimStart().length <= indent) break;
      lines[j] = l.replace(/[^\n]/g, " ");
    }
  }
  return lines.join("\n");
}

/**
 * Files whose DDL is not the project's schema: tests and their support code. A `CREATE TABLE` in a template literal of
 * a test creates scratch tables, not product tables. Excluded: any folder named `__tests__`, `__mocks__`, `test`,
 * `tests`, `spec`, `specs`, `e2e` or `cypress` (at any depth); `*.test.*`, `*.spec.*`, `*.e2e-spec.*`, `*.cy.*`;
 * `test_*.py`, `*_test.<ext>` (Go, Python, Ruby) and `*Test(s).<ext>` (PHP, Java, Kotlin, C#). Real migration folders
 * (`migrations/`, `db/migrate/`, `prisma/migrations/`…) are never excluded by name.
 */
export const isSchemaTestFile = (path: string): boolean =>
  /(^|\/)(__tests__|__mocks__|tests?|specs?|e2e|cypress)\//.test(path) ||
  /[._-](test|spec|e2e-spec|cy)s?\.[^./]+$/.test(path) ||
  /(^|\/)test_[^/]+\.py$/.test(path) ||
  /_test\.[^./]+$/.test(path) ||
  /Tests?\.(php|java|kt|cs)$/.test(path);

/** Renames a table: its foreign keys, and those of the other tables pointing to it, follow the new name. */
function renameTable(e: Status, from: string, to: string) {
  if (from === to) return;
  const t = e.tables.get(from);
  e.tables.delete(from);
  if (!t) return;
  t.table = to;
  if (e.own.delete(from)) e.own.add(to);
  put(e, t);
  for (const x of e.tables.values()) for (const f of x.fks) if (f.table === from) f.table = to;
}

function applyDdl(e: Status, originalText: string, file: string) {
  const text = withoutRollback(normalizeEol(originalText));
  const lineOf = (pos: number) => text.slice(0, pos).split("\n").length;
  const statement = new RegExp(`\\b(CREATE|ALTER|DROP)\\s+(?:TEMPORARY\\s+|UNLOGGED\\s+)?TABLE\\s+(?:IF\\s+(?:NOT\\s+)?EXISTS\\s+)?(?:ONLY\\s+)?${NAME}`, "gi");
  for (let m = statement.exec(text); m; m = statement.exec(text)) {
    const action = m[1]!.toUpperCase(), name = m[3]!;
    const end = m.index + m[0].length;
    if (action === "DROP") {
      drop(e, name);
      // `DROP TABLE a, b, c`
      const more = /^(?:\s*,\s*(?:IF\s+EXISTS\s+)?(?:[`"[]?[A-Za-z_][\w$]*[`"\]]?\s*\.\s*)?[`"[]?([A-Za-z_][\w$]*)[`"\]]?)+/i.exec(text.slice(end, end + 500));
      if (more) for (const n of more[0].matchAll(/,\s*(?:IF\s+EXISTS\s+)?(?:[`"[]?[A-Za-z_][\w$]*[`"\]]?\s*\.\s*)?[`"[]?([A-Za-z_][\w$]*)[`"\]]?/gi)) drop(e, n[1]!);
      continue;
    }
    if (action === "CREATE") {
      const opens = text.indexOf("(", end);
      // `CREATE TABLE x AS SELECT …` or loose text: without a column list there is no schema.
      if (opens < 0 || text.slice(end, opens).trim() !== "") continue;
      const closes = closing(text, opens);
      if (closes < 0) continue;
      const t: SchemaTable = { package: "", table: name, file, line: lineOf(m.index), columns: [], fks: [] };
      for (const p of parts(text.slice(opens + 1, closes))) applyDefinition(t, p.text, file, lineOf(opens + 1 + p.pos + (p.text.length - p.text.trimStart().length)));
      put(e, t);
      continue;
    }
    // ALTER TABLE x <comma-separated actions> up to the `;` or the end of the string that contains it.
    const rest = text.slice(end, end + 4000);
    const cut = /;|['"`]\s*[),;]/.exec(rest);
    const actions = rest.slice(0, cut ? cut.index : rest.length);
    const t = e.tables.get(name) ?? { package: "", table: name, file, line: lineOf(m.index), columns: [], fks: [] };
    let touched = false, renamed = false;
    for (const p of parts(actions)) {
      const a = p.text.trim();
      const l = lineOf(end + p.pos);
      const adds = /^ADD\s+(?:COLUMN\s+)?(?:IF\s+NOT\s+EXISTS\s+)?(.+)$/is.exec(a);
      const removes = new RegExp(`^DROP\\s+(?:COLUMN\\s+)?(?:IF\\s+EXISTS\\s+)?${ID}`, "i").exec(a);
      const renamesTable = new RegExp(`^RENAME\\s+(?:TO|AS)\\s+${NAME}\\s*$`, "i").exec(a);
      const renamesColumn = new RegExp(`^RENAME\\s+(?:COLUMN\\s+)?${ID}\\s+TO\\s+${ID}\\s*$`, "i").exec(a);
      if (renamesTable) {
        renameTable(e, name, renamesTable[2]!);
        renamed = true;
        break;
      }
      if (renamesColumn) {
        const col = t.columns.find((c) => c.name === renamesColumn[1]);
        if (col) {
          col.name = renamesColumn[2]!;
          for (const f of t.fks) f.columns = f.columns.map((c) => (c === renamesColumn[1] ? renamesColumn[2]! : c));
          touched = true;
        }
        continue;
      }
      const changes = new RegExp(`^(?:MODIFY|CHANGE)\\s+(?:COLUMN\\s+)?(?:${ID}\\s+)?(${ID}\\s+.+)$`, "is").exec(a);
      if (adds) {
        const def = adds[1]!.replace(/^CONSTRAINT\s+\S+\s+(?=FOREIGN|PRIMARY)/i, "");
        const before = t.columns.length + t.fks.length;
        applyDefinition(t, def, file, l);
        touched ||= t.columns.length + t.fks.length !== before || /PRIMARY/i.test(def);
      } else if (removes && !/^DROP\s+(CONSTRAINT|INDEX|FOREIGN|PRIMARY|KEY)\b/i.test(a)) {
        t.columns = t.columns.filter((c) => c.name !== removes[1]);
        t.fks = t.fks.filter((f) => !f.columns.includes(removes[1]!));
        touched = true;
      } else if (changes) {
        const old = /^CHANGE/i.test(a) ? changes[1] : undefined;
        if (old) t.columns = t.columns.filter((c) => c.name !== old);
        applyDefinition(t, changes[2]!, file, l);
        touched = true;
      }
    }
    if (touched && !renamed) put(e, t);
  }
}

/** Body of each `interface X { … }` of the file, with the line where it starts. */
function interfaces(text: string): Map<string, { body: string; start: number; line: number }> {
  const out = new Map<string, { body: string; start: number; line: number }>();
  const re = /(?:^|\n)\s*(?:export\s+)?interface\s+([A-Za-z_$][\w$]*)\s*(?:<[^>{]*>)?\s*\{/g;
  for (let m = re.exec(text); m; m = re.exec(text)) {
    const opens = m.index + m[0].length - 1;
    let level = 0, i = opens;
    for (; i < text.length; i++) {
      if (text[i] === "{") level++;
      else if (text[i] === "}" && --level === 0) break;
    }
    if (i >= text.length) continue;
    out.set(m[1]!, { body: text.slice(opens + 1, i), start: opens + 1, line: text.slice(0, m.index + m[0].indexOf("interface")).split("\n").length + (m[0].startsWith("\n") ? 1 : 0) - (m[0].startsWith("\n") ? 1 : 0) });
  }
  return out;
}

/** Zero-level `name: type;` in an interface body, without comments. */
function members(body: string): Array<{ name: string; type: string }> {
  const commentsClean = body.replace(/\/\*[\s\S]*?\*\//g, "").replace(/\/\/[^\n]*/g, "");
  const out: Array<{ name: string; type: string }> = [];
  for (const l of commentsClean.split("\n")) {
    const m = /^\s*(?:readonly\s+)?(["']?)([^"':\s?]+)\1\??\s*:\s*(.+?);?\s*$/.exec(l);
    if (m) out.push({ name: m[2]!, type: m[3]!.trim() });
  }
  return out;
}

/**
 * Kysely types (`kysely-codegen` or hand-written): an interface whose members are all other interfaces of the file is
 * the base (`DB { user: User }`); each member is a table and the fields of its interface, the columns. `Generated<T>`
 * and `ColumnType<S, …>` are read as `T` and `S`; `| null`, as a nullable column. Kysely does not say which is the
 * primary key: it is left unmarked.
 */
function applyKysely(e: Status, text: string, file: string) {
  const ifs = interfaces(text);
  for (const [, base] of ifs) {
    const ms = members(base.body);
    if (ms.length < 1 || !ms.every((m) => ifs.has(m.type))) continue;
    for (const m of ms) {
      const def = ifs.get(m.type)!;
      const table = m.name.split(".").pop()!;
      const columns: RawColumn[] = members(def.body).map((c) => {
        const alternatives = c.type.split("|").map((x) => x.trim());
        const nullish = alternatives.includes("null");
        let type = alternatives.filter((x) => x !== "null").join(" | ");
        for (let g = /^(?:Generated|GeneratedAlways)<(.+)>$/.exec(type); g; g = /^(?:Generated|GeneratedAlways)<(.+)>$/.exec(type)) type = g[1]!.trim();
        const ct = /^ColumnType<\s*([^,>]+)/.exec(type);
        if (ct) type = ct[1]!.trim();
        if (/^(["'][^"']*["']\s*\|?\s*)+$/.test(type)) type = "enum(" + type.split("|").map((x) => x.trim().replace(/^["']|["']$/g, "")).join(", ") + ")";
        return { name: c.name, type: type.length > 80 ? type.slice(0, 77) + "…" : type, nullable: nullish, pk: false };
      });
      if (columns.length) put(e, { package: "", table, file, line: def.line, columns, fks: [] }, true);
    }
  }
}

/** Prisma models: scalar fields as columns, `@relation(fields, references)` as a foreign key, `@@map` as the name. */
function applyPrisma(e: Status, text: string, file: string) {
  const lines = text.split("\n");
  const models = new Map<string, { table: string; start: number; end: number }>();
  for (let i = 0; i < lines.length; i++) {
    const m = /^\s*model\s+(\w+)\s*\{/.exec(lines[i]!);
    if (!m) continue;
    let end = i;
    while (end < lines.length && !/^\s*\}/.test(lines[end]!)) end++;
    const map = lines.slice(i, end).map((l) => /@@map\(\s*"([^"]+)"/.exec(l)?.[1]).find(Boolean);
    models.set(m[1]!, { table: map ?? m[1]!, start: i, end });
  }
  for (const [, mod] of models) {
    const t: SchemaTable = { package: "", table: mod.table, file, line: mod.start + 1, columns: [], fks: [] };
    for (let i = mod.start + 1; i < mod.end; i++) {
      const c = /^\s*(\w+)\s+(\w+)(\[\])?(\?)?(.*)$/.exec(lines[i]!);
      if (!c || lines[i]!.trim().startsWith("//") || lines[i]!.trim().startsWith("@@")) continue;
      const [, name, type, isList, optional, rest] = c;
      const other = models.get(type!);
      if (other) {
        const rel = /@relation\([^)]*fields:\s*\[([^\]]*)\][^)]*references:\s*\[([^\]]*)\]/.exec(rest!);
        if (rel) t.fks.push({ columns: list(rel[1]!), table: other.table, refColumns: list(rel[2]!), file, line: i + 1 });
        continue;
      }
      if (isList && !/^(String|Int|BigInt|Float|Decimal|Boolean|DateTime|Json|Bytes)$/.test(type!)) continue;
      const physical = /@map\(\s*"([^"]+)"/.exec(rest!)?.[1] ?? name!;
      t.columns.push({ name: physical, type: `${type!.toLowerCase()}${isList ? "[]" : ""}`, nullable: !!optional, pk: /@id\b/.test(rest!) });
    }
    put(e, t, true);
  }
}

export const schemaParser: Parser = {
  name: "schema-parser",
  detect: (repo) => repo.files.some((a) => WITH_DDL.test(a) || IS_PRISMA.test(a)),
  extract(repo: SourceRepo): Extraction {
    const out = emptyExtraction("schema-parser");
    const e: Status = { tables: new Map(), models: new Map(), own: new Set(), copy: false };
    const ap = applier(e);
    for (const file of repo.files) {
      const prisma = IS_PRISMA.test(file);
      if (!prisma && !WITH_DDL.test(file)) continue;
      if (isSchemaTestFile(file)) continue;
      let text: string;
      try {
        text = readFileSync(join(repo.root, file), "utf8");
      } catch {
        continue;
      }
      e.copy = /\.sql$/i.test(file) ? IS_DUMP.test(text.slice(0, 4000)) : IS_GENERATED.test(text.slice(0, 4000));
      if (prisma) applyPrisma(e, text, file);
      else if (HAS_DDL.test(text)) applyDdl(e, text, file);
      if (IS_TS.test(file) && USES_KYSELY.test(text)) applyKysely(e, text, file);
      if (!prisma) applyOrm(withoutRollback(text), file, ap);
    }
    for (const [k, t] of e.models) if (!e.tables.has(k)) e.tables.set(k, t);
    out.schema = [...e.tables.values()]
      .filter((t) => t.columns.length > 0)
      .map((t) => ({ ...t, package: packageOf(repo, t.file), ...(e.own.has(t.table) ? {} : { mirror: true as const }) }))
      .sort((a, b) => cmp(a.table, b.table));
    return out;
  },
};
