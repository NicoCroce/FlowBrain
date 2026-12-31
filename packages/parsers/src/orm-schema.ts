import type { RawColumn, SchemaTable } from "./types.js";

/**
 * Schema declared by an ORM or a migration builder, without SQL. Each reader recognizes its form by the text (not by
 * repo dependencies): so a repo with several ORMs, or with one added later, is read on its own.
 *
 * - **Migrations as code** (Laravel `Schema::create`, Knex `createTable`, Rails `create_table`): they are the real
 *   schema and are applied in order, like DDL (`migrations`).
 * - **Schema declarations** (Drizzle `pgTable`, Kysely types): also the real schema (`migrations`, no order that
 *   matters).
 * - **Models** (TypeORM, MikroORM, sequelize-typescript, Sequelize, Mongoose, Doctrine, JPA/Hibernate, Django,
 *   SQLAlchemy, GORM): they describe the table from the code; they only complete the tables the real schema did not
 *   define (`models`). The table name comes from the declaration or, if absent, from each ORM's convention.
 *
 * What none understands is completed by a project extractor (`schema` section), and the coverage says which tables were
 * left without columns.
 */

export interface Applier {
  /** New or replaced table (the real schema). `described`: it says how the table is, but does not create it. */
  create(t: Omit<SchemaTable, "package">, described?: boolean): void;
  /** Changes to an existing table (incremental migration). */
  add(table: string, cols: RawColumn[], file: string, line: number): void;
  remove(table: string, columns: string[]): void;
  delete(table: string): void;
  /** Table described by a model: it only counts if the real schema does not bring it. */
  model(t: Omit<SchemaTable, "package">): void;
}

// ------------------------------------------------------------------ utilidades

const lineOf = (text: string, pos: number) => text.slice(0, pos).split("\n").length;
export const snake = (s: string) => s.replace(/([a-z0-9])([A-Z])/g, "$1_$2").replace(/([A-Z]+)([A-Z][a-z])/g, "$1_$2").toLowerCase();
export function plural(s: string): string {
  if (/(s|x|z|ch|sh)$/i.test(s)) return s + "es";
  if (/[^aeiou]y$/i.test(s)) return s.slice(0, -1) + "ies";
  return s + "s";
}
const col = (name: string, type: string, nullish: boolean, pk = false): RawColumn => ({ name, type: (type || "?").replace(/\s+/g, " ").trim().slice(0, 80), nullable: pk ? false : nullish, pk });

/**
 * Position of the closing that corresponds to the opening at `open` (`(`, `{` or `[`), skipping strings and comments;
 * -1 if it does not close.
 */
export function closingOf(text: string, opens: number): number {
  const par: Record<string, string> = { "(": ")", "{": "}", "[": "]" };
  const a = text[opens]!, c = par[a];
  if (!c) return -1;
  let level = 0;
  for (let i = opens; i < text.length; i++) {
    const ch = text[i]!;
    if (ch === '"' || ch === "'" || ch === "`") {
      for (i++; i < text.length && text[i] !== ch; i++) if (text[i] === "\\") i++;
      continue;
    }
    if (ch === "/" && text[i + 1] === "/") { i = text.indexOf("\n", i); if (i < 0) return -1; continue; }
    if (ch === "/" && text[i + 1] === "*") { i = text.indexOf("*/", i + 2); if (i < 0) return -1; i++; continue; }
    if (ch === a) level++;
    else if (ch === c && --level === 0) return i;
  }
  return -1;
}

/** Zero-level `key: value` entries of a literal object (without the braces). */
function entries(body: string, base: number): Array<{ key: string; value: string; pos: number }> {
  const out: Array<{ key: string; value: string; pos: number }> = [];
  let i = 0;
  while (i < body.length) {
    const m = /^\s*(?:\/\/[^\n]*\n\s*|\/\*[\s\S]*?\*\/\s*)*(?:(["'])([^"']+)\1|([A-Za-z_$][\w$]*))\s*:\s*/.exec(body.slice(i));
    if (!m) {
      const sig = body.indexOf(",", i);
      if (sig < 0) break;
      i = sig + 1;
      continue;
    }
    const fromCommit = i + m[0].length;
    let j = fromCommit;
    for (; j < body.length && body[j] !== ","; j++) {
      const ch = body[j]!;
      if (ch === "(" || ch === "{" || ch === "[") { const k = closingOf(body, j); if (k < 0) { j = body.length; break; } j = k; }
      else if (ch === '"' || ch === "'" || ch === "`") { for (j++; j < body.length && body[j] !== ch; j++) if (body[j] === "\\") j++; }
    }
    out.push({ key: m[2] ?? m[3]!, value: body.slice(fromCommit, j).trim(), pos: base + i + m[0].search(/\S/) });
    i = j + 1;
  }
  return out;
}

const chain = (s: string | undefined) => (s ? /^\s*["'`]([^"'`]+)["'`]/.exec(s)?.[1] : undefined);
const option = (args: string, ...names: string[]) => {
  for (const n of names) {
    const m = new RegExp(`\\b${n}\\s*[:=]\\s*["'\`]([^"'\`]+)["'\`]`).exec(args);
    if (m) return m[1];
  }
  return undefined;
};
const truthy = (args: string, ...names: string[]) => names.some((n) => new RegExp(`\\b${n}\\s*[:=]\\s*(true|True)\\b`).test(args));
const falsy = (args: string, ...names: string[]) => names.some((n) => new RegExp(`\\b${n}\\s*[:=]\\s*(false|False)\\b`).test(args));

// ------------------------------------------------------------------ TypeScript / JavaScript

const DECO_TABLE = /@(Entity|Table|Schema)\s*(\()?/g;
const DECO_COLUMN = /^(Column|PrimaryGeneratedColumn|PrimaryColumn|CreateDateColumn|UpdateDateColumn|DeleteDateColumn|VersionColumn|ObjectIdColumn|Property|PrimaryKey|SerializedPrimaryKey|Enum|Prop|JoinColumn)$/;

/**
 * Classes with decorators: TypeORM and MikroORM (`@Entity`), sequelize-typescript (`@Table`), Nest's Mongoose
 * (`@Schema` + `@Prop`).
 */
function decorators(text: string, file: string, ap: Applier) {
  for (let m = DECO_TABLE.exec(text); m; m = DECO_TABLE.exec(text)) {
    const typeDeco = m[1]!;
    let args = "";
    if (m[2]) {
      const k = closingOf(text, m.index + m[0].length - 1);
      if (k < 0) continue;
      args = text.slice(m.index + m[0].length, k);
    }
    const cl = /^[\s\S]*?\bclass\s+([A-Za-z_$][\w$]*)[^{]*\{/.exec(text.slice(m.index, m.index + 3000));
    if (!cl) continue;
    const opens = m.index + cl[0].length - 1, closes = closingOf(text, opens);
    if (closes < 0) continue;
    const cls = cl[1]!, body = text.slice(opens + 1, closes);
    const columns: RawColumn[] = [];
    let pending: Array<{ name: string; args: string }> = [];
    let i = 0;
    while (i < body.length) {
      const rest = body.slice(i);
      const blank = /^(\s+|\/\/[^\n]*|\/\*[\s\S]*?\*\/)/.exec(rest);
      if (blank) { i += blank[0].length; continue; }
      const deco = /^@([A-Za-z_$][\w$]*)\s*/.exec(rest);
      if (deco) {
        let a = "", end = i + deco[0].length;
        if (body[end] === "(") { const k = closingOf(body, end); if (k < 0) break; a = body.slice(end + 1, k); end = k + 1; }
        pending.push({ name: deco[1]!, args: a });
        i = end;
        continue;
      }
      const prop = /^(?:(?:public|private|protected|readonly|declare|override|static|accessor)\s+)*([A-Za-z_$][\w$]*)\s*([?!])?\s*:\s*([^;=\n]+)/.exec(rest);
      const decos = pending.filter((d) => DECO_COLUMN.test(d.name) || d.name === "AllowNull" || d.name === "AutoIncrement");
      if (prop && decos.some((d) => DECO_COLUMN.test(d.name))) {
        const whole = decos.map((d) => d.args).join(" ");
        const join = decos.find((d) => d.name === "JoinColumn");
        const tsType = prop[3]!.trim();
        const name = (join ? option(join.args, "name") : undefined) ?? option(whole, "name", "field", "fieldName") ?? prop[1]!;
        const pk = decos.some((d) => /^(PrimaryGeneratedColumn|PrimaryColumn|PrimaryKey|SerializedPrimaryKey|ObjectIdColumn)$/.test(d.name)) || truthy(whole, "primary", "primaryKey");
        const type = option(whole, "type", "columnType") ?? chain(decos.find((d) => /Column$/.test(d.name))?.args) ?? /DataTypes?\.(\w+)/.exec(whole)?.[1]?.toLowerCase() ?? (join ? "fk" : tsType.replace(/\s*\|\s*(null|undefined)\b/g, ""));
        const nullish = truthy(whole, "nullable", "allowNull") || decos.some((d) => d.name === "AllowNull" && !/false/.test(d.args)) || (prop[2] === "?" && !falsy(whole, "nullable")) || /\|\s*null\b/.test(tsType) || (typeDeco === "Schema" && !truthy(whole, "required"));
        if (!columns.some((c) => c.name === name)) columns.push(col(name, type, nullish, pk));
      }
      pending = [];
      const end = rest.search(/[;\n]/);
      if (end < 0) break;
      // A method: skip its whole body.
      const line = rest.slice(0, end);
      const brace = line.indexOf("{");
      if (!prop && brace >= 0 && /\)\s*(:\s*[^{]+)?\{/.test(line)) { const k = closingOf(body, i + brace); i = k < 0 ? body.length : k + 1; continue; }
      i += end + 1;
    }
    if (!columns.length) continue;
    const explicit = chain(args) ?? option(args, "name", "tableName", "collection");
    const table = explicit ?? (typeDeco === "Entity" ? snake(cls) : typeDeco === "Table" ? plural(cls) : plural(cls.toLowerCase()));
    if (typeDeco === "Schema" && !columns.some((c) => c.name === "_id")) columns.unshift(col("_id", "ObjectId", false, true));
    ap.model({ table, file, line: lineOf(text, m.index), columns, fks: [] });
  }
}

/**
 * Sequelize without decorators: `sequelize.define('Order', {…}, { tableName })` and `Order.init({…}, { tableName })`.
 */
function sequelize(text: string, file: string, ap: Applier) {
  const re = /\.define\(\s*["'`](\w+)["'`]\s*,\s*\{|\b([A-Z][\w$]*)\.init\(\s*\{/g;
  for (let m = re.exec(text); m; m = re.exec(text)) {
    const opens = m.index + m[0].length - 1, closes = closingOf(text, opens);
    if (closes < 0) continue;
    const after = text.slice(closes + 1, closes + 600);
    const options = /^\s*,\s*\{/.test(after) ? after.slice(0, Math.max(0, closingOf(after, after.indexOf("{")))) : "";
    const model = m[1] ?? option(options, "modelName") ?? m[2]!;
    const table = option(options, "tableName") ?? (truthy(options, "freezeTableName") ? model : plural(model));
    const columns = entries(text.slice(opens + 1, closes), opens + 1).map((e) => {
      const type = /(?:DataTypes?|Sequelize)\.(\w+)/.exec(e.value)?.[1]?.toLowerCase() ?? "?";
      const obj = e.value.startsWith("{");
      return col(obj ? option(e.value, "field") ?? e.key : e.key, type, obj ? !falsy(e.value, "allowNull") && !truthy(e.value, "primaryKey") : true, obj && truthy(e.value, "primaryKey"));
    });
    if (columns.length) ap.model({ table, file, line: lineOf(text, m.index), columns, fks: [] });
  }
}

/**
 * Mongoose: `const s = new Schema({…}, { collection })` joined to its `model('User', s)`. Without `collection`, the
 * model name in lowercase and plural.
 */
function mongoose(text: string, file: string, ap: Applier) {
  const schemas = new Map<string, { fields: RawColumn[]; collection: string | undefined; pos: number }>();
  const re = /(?:const|let|var)\s+([A-Za-z_$][\w$]*)\s*(?::[^=]+)?=\s*new\s+(?:mongoose\.)?Schema\s*(?:<[^>]*>)?\s*\(\s*\{/g;
  for (let m = re.exec(text); m; m = re.exec(text)) {
    const opens = m.index + m[0].length - 1, closes = closingOf(text, opens);
    if (closes < 0) continue;
    const after = text.slice(closes + 1, closes + 400);
    const fields = entries(text.slice(opens + 1, closes), opens + 1).map((e) => {
      const type = /^\[/.test(e.value) ? "array" : /^\{/.test(e.value) ? (/\btype\s*:\s*([\w.[\]]+)/.exec(e.value)?.[1] ?? "object") : e.value.split(/[\s,]/)[0]!;
      return col(e.key, type.replace(/^(mongoose\.)?Schema\.Types\./, ""), !truthy(e.value, "required"));
    });
    schemas.set(m[1]!, { fields: [col("_id", "ObjectId", false, true), ...fields], collection: /^\s*,\s*\{/.test(after) ? option(after, "collection") : undefined, pos: m.index });
  }
  const mod = /\bmodel\s*(?:<[^>]*>)?\(\s*["'`](\w+)["'`]\s*,\s*([A-Za-z_$][\w$]*)\s*(?:,\s*["'`](\w+)["'`])?/g;
  for (let m = mod.exec(text); m; m = mod.exec(text)) {
    const s = schemas.get(m[2]!);
    if (!s) continue;
    ap.model({ table: m[3] ?? s.collection ?? plural(m[1]!.toLowerCase()), file, line: lineOf(text, s.pos), columns: s.fields, fks: [] });
  }
}

/**
 * Drizzle: `pgTable('orders', { id: serial('id').primaryKey(), … })` (also `mysqlTable`, `sqliteTable`). It is the
 * real schema, but what creates the table is its SQL migration.
 */
function drizzle(text: string, file: string, ap: Applier) {
  const re = /\b(?:pg|mysql|sqlite|singlestore)Table\s*\(\s*["'`]([\w.]+)["'`]\s*,\s*(?:\([^)]*\)\s*=>\s*\(?\s*)?\{/g;
  for (let m = re.exec(text); m; m = re.exec(text)) {
    const opens = m.index + m[0].length - 1, closes = closingOf(text, opens);
    if (closes < 0) continue;
    const columns = entries(text.slice(opens + 1, closes), opens + 1).map((e) => {
      const b = /^(?:\w+\.)?(\w+)\s*\(\s*(?:["'`](\w+)["'`])?/.exec(e.value);
      const pk = /\.primaryKey\(/.test(e.value);
      return col(b?.[2] ?? e.key, b?.[1] ?? "?", !pk && !/\.notNull\(/.test(e.value), pk);
    });
    if (columns.length) ap.create({ table: m[1]!.split(".").pop()!, file, line: lineOf(text, m.index), columns, fks: [] }, true);
  }
}

/**
 * Migration builders with one variable per table (`t.string('name')`, `$table->string('name')`): Knex and Laravel.
 * `nullByDefault` says whether a column without modifiers admits null (Knex yes, Laravel no).
 */
function constructorBody(body: string, base: number, text: string, v: string, arrow: string, nullByDefault: boolean) {
  const cols: RawColumn[] = [], removes: string[] = [];
  const re = new RegExp(`${v.replace(/\$/g, "\\$")}\\s*${arrow}\\s*(\\w+)\\s*\\(([^)]*)\\)([^;\\n]*)`, "g");
  for (let m = re.exec(body); m; m = re.exec(body)) {
    const method = m[1]!, args = m[2]!, mods = m[3]!;
    const name = chain(args);
    const nullish = /notNullable\s*\(|\bnullable\s*\(\s*false/.test(mods) ? false : /\bnullable\s*\(\s*(true)?\s*\)/.test(mods) ? true : nullByDefault;
    const pkMod = /->primary\(\)|\.primary\(\)/.test(mods);
    if (/^dropColumns?$/.test(method)) { removes.push(...[...args.matchAll(/["'`](\w+)["'`]/g)].map((x) => x[1]!)); continue; }
    if (method === "id" || method === "increments" || method === "bigIncrements") { cols.push(col(name ?? "id", method === "id" ? "bigint" : method, false, true)); continue; }
    if (/^(timestamps|timestampsTz|nullableTimestamps)$/.test(method)) { cols.push(col("created_at", "timestamp", true), col("updated_at", "timestamp", true)); continue; }
    if (/^softDeletes(Tz)?$/.test(method)) { cols.push(col(name ?? "deleted_at", "timestamp", true)); continue; }
    if (method === "rememberToken") { cols.push(col("remember_token", "string", true)); continue; }
    if (/^(index|unique|primary|foreign|drop\w*|rename\w*|engine|charset|collation|comment|temporary|after|check|spatialIndex|fullText|references|inTable|onDelete|onUpdate|setNullable|dropNullable)$/.test(method)) {
      if (method === "primary") for (const x of args.matchAll(/["'`](\w+)["'`]/g)) { const c = cols.find((y) => y.name === x[1]); if (c) { c.pk = true; c.nullable = false; } }
      continue;
    }
    if (!name) continue;
    cols.push(col(name, method === "foreignId" || method === "foreignUuid" ? "fk" : method, nullish, pkMod));
  }
  return { cols, removes, line: (pos: number) => lineOf(text, base + pos) };
}

function knex(text: string, file: string, ap: Applier) {
  const re = /\.(createTable(?:IfNotExists)?|alterTable|table)\s*\(\s*["'`](\w+)["'`]\s*,\s*(?:async\s*)?(?:function\s*)?\(?\s*([A-Za-z_$][\w$]*)\s*\)?\s*(?:=>)?\s*\{/g;
  for (let m = re.exec(text); m; m = re.exec(text)) {
    const opens = m.index + m[0].length - 1, closes = closingOf(text, opens);
    if (closes < 0) continue;
    const { cols, removes } = constructorBody(text.slice(opens + 1, closes), opens + 1, text, m[3]!, "\\.", true);
    const line = lineOf(text, m.index);
    if (m[1]!.startsWith("create")) ap.create({ table: m[2]!, file, line, columns: cols, fks: [] });
    else { ap.add(m[2]!, cols, file, line); if (removes.length) ap.remove(m[2]!, removes); }
  }
  for (const m of text.matchAll(/\.dropTable(?:IfExists)?\s*\(\s*["'`](\w+)["'`]/g)) ap.delete(m[1]!);
}

// ------------------------------------------------------------------ PHP

function laravel(text: string, file: string, ap: Applier) {
  const re = /Schema::(create|table)\s*\(\s*["'](\w+)["']\s*,\s*(?:static\s+)?function\s*\(\s*(?:Blueprint\s+)?(\$\w+)\s*\)\s*(?:use\s*\([^)]*\)\s*)?\{/g;
  for (let m = re.exec(text); m; m = re.exec(text)) {
    const opens = m.index + m[0].length - 1, closes = closingOf(text, opens);
    if (closes < 0) continue;
    const { cols, removes } = constructorBody(text.slice(opens + 1, closes), opens + 1, text, m[3]!, "->", false);
    const line = lineOf(text, m.index);
    if (m[1] === "create") ap.create({ table: m[2]!, file, line, columns: cols, fks: [] });
    else { ap.add(m[2]!, cols, file, line); if (removes.length) ap.remove(m[2]!, removes); }
  }
  for (const m of text.matchAll(/Schema::drop(?:IfExists)?\s*\(\s*["'](\w+)["']/g)) ap.delete(m[1]!);
}

/**
 * Doctrine: entity with attributes (`#[ORM\Column]`) or annotations (`@ORM\Column`). Without a table name, the class in
 * snake_case.
 */
function doctrine(text: string, file: string, ap: Applier) {
  const cl = /\bclass\s+(\w+)[^{]*\{/.exec(text);
  if (!cl || !/(ORM\\Entity|@Entity\b|#\[Entity\b)/.test(text.slice(0, cl.index + cl[0].length))) return;
  const head = text.slice(0, cl.index);
  const table = /(?:ORM\\)?Table\s*\(\s*(?:name\s*[:=]\s*)?["'](\w+)["']/.exec(head)?.[1] ?? snake(cl[1]!);
  const columns: RawColumn[] = [];
  const re = /((?:\s*(?:#\[[^\]]*(?:\[[^\]]*\][^\]]*)*\]|\/\*\*[\s\S]*?\*\/))+)\s*(?:public|protected|private)\s+(?:readonly\s+)?(\??[\w\\|]+\s+)?\$(\w+)/g;
  for (let m = re.exec(text); m; m = re.exec(text)) {
    const meta = m[1]!;
    const join = /JoinColumn\s*\(([^)]*)\)/.exec(meta);
    const column = /(?:ORM\\|@|#\[)Column\b\s*(?:\(([^)]*)\))?/.exec(meta);
    if (!column && !join) continue;
    const args = column?.[1] ?? join?.[1] ?? "";
    const name = option(args, "name") ?? (join ? `${snake(m[3]!)}_id` : snake(m[3]!));
    const type = option(args, "type") ?? /Types::(\w+)/.exec(args)?.[1]?.toLowerCase() ?? (join ? "fk" : (m[2] ?? "").replace(/^\?/, "").trim());
    columns.push(col(name, type, truthy(args, "nullable") || (m[2] ?? "").startsWith("?"), /(ORM\\|@|#\[)Id\b/.test(meta)));
  }
  if (columns.length) ap.model({ table, file, line: lineOf(text, cl.index), columns, fks: [] });
}

// ------------------------------------------------------------------ Java (JPA / Hibernate)

function jpa(text: string, file: string, ap: Applier) {
  const cl = /@Entity\b[\s\S]*?\bclass\s+(\w+)[^{]*\{/.exec(text);
  if (!cl) return;
  const opens = cl.index + cl[0].length - 1, closes = closingOf(text, opens);
  if (closes < 0) return;
  const table = /@Table\s*\(\s*(?:name\s*=\s*)?"(\w+)"/.exec(cl[0])?.[1] ?? snake(cl[1]!);
  const body = text.slice(opens + 1, closes);
  const columns: RawColumn[] = [];
  const re = /((?:\s*@\w+(?:\([^)]*\))?)*)\s*(?:private|protected|public)\s+(?!static\b)(?:final\s+)?([\w<>,.?\s[\]]+?)\s+(\w+)\s*(?:=[^;]*)?;/g;
  for (let m = re.exec(body); m; m = re.exec(body)) {
    const annot = m[1]!;
    if (/@(Transient|OneToMany|ManyToMany)\b/.test(annot)) continue;
    const args = /@Column\s*\(([^)]*)\)/.exec(annot)?.[1] ?? /@JoinColumn\s*\(([^)]*)\)/.exec(annot)?.[1] ?? "";
    const join = /@(ManyToOne|OneToOne)\b/.test(annot);
    const name = option(args, "name") ?? (join ? `${snake(m[3]!)}_id` : snake(m[3]!));
    columns.push(col(name, join ? "fk" : m[2]!.trim(), !falsy(args, "nullable") && !/@(Id|NotNull)\b/.test(annot) && !/^(int|long|boolean|double|float|short|byte|char)$/.test(m[2]!.trim()), /@Id\b/.test(annot)));
  }
  if (columns.length) ap.model({ table, file, line: lineOf(text, cl.index), columns, fks: [] });
}

// ------------------------------------------------------------------ Go (GORM)

function gorm(text: string, file: string, ap: Applier) {
  const re = /type\s+(\w+)\s+struct\s*\{/g;
  for (let m = re.exec(text); m; m = re.exec(text)) {
    const opens = m.index + m[0].length - 1, closes = closingOf(text, opens);
    if (closes < 0) continue;
    const body = text.slice(opens + 1, closes);
    if (!/gorm:"/.test(body) && !/^\s*gorm\.Model\s*$/m.test(body)) continue;
    const columns: RawColumn[] = [];
    if (/^\s*gorm\.Model\s*$/m.test(body)) columns.push(col("id", "uint", false, true), col("created_at", "time.Time", true), col("updated_at", "time.Time", true), col("deleted_at", "gorm.DeletedAt", true));
    for (const f of body.matchAll(/^\s*([A-Z]\w*)\s+([*\w.[\]]+)\s*(`[^`]*`)?/gm)) {
      const tag = /gorm:"([^"]*)"/.exec(f[3] ?? "")?.[1] ?? "";
      if (tag === "-" || /^\[\]/.test(f[2]!)) continue;
      const name = /column:(\w+)/.exec(tag)?.[1] ?? snake(f[1]!);
      columns.push(col(name, /type:([^;]+)/.exec(tag)?.[1] ?? f[2]!.replace(/^\*/, ""), f[2]!.startsWith("*") && !/not null/i.test(tag), /primaryKey|primary_key/i.test(tag) || f[1] === "ID"));
    }
    const explicit = new RegExp(`func\\s*\\(\\w*\\s*\\*?${m[1]}\\)\\s*TableName\\(\\)\\s*string\\s*\\{\\s*return\\s*"(\\w+)"`).exec(text)?.[1];
    if (columns.length) ap.model({ table: explicit ?? plural(snake(m[1]!)), file, line: lineOf(text, m.index), columns, fks: [] });
  }
}

// ------------------------------------------------------------------ Python

/** Python classes with their body (the lines more indented than the class). */
function pyClasses(text: string): Array<{ name: string; bases: string; body: string; pos: number }> {
  const out: Array<{ name: string; bases: string; body: string; pos: number }> = [];
  for (const m of text.matchAll(/^([ \t]*)class\s+(\w+)\s*\(([^)]*)\)\s*:/gm)) {
    const indent = m[1]!.length, fromCommit = m.index! + m[0].length;
    const lines = text.slice(fromCommit).split("\n").slice(1);
    const body: string[] = [];
    for (const l of lines) {
      if (l.trim() && l.length - l.trimStart().length <= indent) break;
      body.push(l);
    }
    out.push({ name: m[2]!, bases: m[3]!, body: body.join("\n"), pos: m.index! });
  }
  return out;
}

function django(text: string, file: string, ap: Applier) {
  const parts = file.split("/");
  const app = parts[parts.length - 2] === "models" ? parts[parts.length - 3] : parts[parts.length - 2];
  for (const c of pyClasses(text)) {
    if (!/\bModel\b/.test(c.bases) || /abstract\s*=\s*True/.test(c.body)) continue;
    const columns: RawColumn[] = [];
    for (const f of c.body.matchAll(/^\s+(\w+)\s*=\s*(?:models\.)?(\w+(?:Field|Key))\s*\((.*)$/gm)) {
      if (f[2] === "ManyToManyField") continue;
      const fk = f[2] === "ForeignKey" || f[2] === "OneToOneField";
      columns.push(col(option(f[3]!, "db_column") ?? (fk ? `${f[1]}_id` : f[1]!), fk ? "fk" : f[2]!, truthy(f[3]!, "null"), truthy(f[3]!, "primary_key")));
    }
    if (!columns.some((x) => x.pk)) columns.unshift(col("id", "AutoField", false, true));
    const table = /db_table\s*=\s*["'](\w+)["']/.exec(c.body)?.[1] ?? `${app ?? "app"}_${c.name.toLowerCase()}`;
    ap.model({ table, file, line: lineOf(text, c.pos), columns, fks: [] });
  }
}

function sqlalchemy(text: string, file: string, ap: Applier) {
  for (const c of pyClasses(text)) {
    const table = /__tablename__\s*=\s*["'](\w+)["']/.exec(c.body)?.[1];
    if (!table) continue;
    const columns: RawColumn[] = [];
    for (const f of c.body.matchAll(/^\s+(\w+)\s*(?::\s*Mapped\[(.+?)\])?\s*=\s*(?:\w+\.)?(Column|mapped_column)\s*\((.*)$/gm)) {
      const args = f[4]!;
      const name = chain(args) ?? f[1]!;
      const type = /^\s*(?:["'][^"']*["']\s*,\s*)?(?:\w+\.)?(\w+)\b(?!\s*=)/.exec(args)?.[1] ?? f[2]?.replace(/^Optional\[(.*)\]$/, "$1").replace(/\s*\|\s*None$/, "") ?? "?";
      const pk = truthy(args, "primary_key");
      columns.push(col(name, /ForeignKey/.test(args) ? "fk" : type, truthy(args, "nullable") || (!falsy(args, "nullable") && !pk && (f[2] ? /Optional\[|\|\s*None/.test(f[2]) : true)), pk));
    }
    if (columns.length) ap.model({ table, file, line: lineOf(text, c.pos), columns, fks: [] });
  }
  // "Core" style: Table('pedidos', metadata, Column('id', Integer, primary_key=True), …)
  for (const m of text.matchAll(/\bTable\s*\(\s*["'](\w+)["']\s*,/g)) {
    const opens = text.indexOf("(", m.index!), closes = closingOf(text, opens);
    if (closes < 0) continue;
    const columns = [...text.slice(opens, closes).matchAll(/Column\s*\(\s*["'](\w+)["']\s*,\s*(?:\w+\.)?(\w+)([^)]*(?:\([^)]*\)[^)]*)*)\)/g)].map((x) => col(x[1]!, x[2]!, !falsy(x[3]!, "nullable") && !truthy(x[3]!, "primary_key"), truthy(x[3]!, "primary_key")));
    if (columns.length) ap.create({ table: m[1]!, file, line: lineOf(text, m.index!), columns, fks: [] });
  }
}

// ------------------------------------------------------------------ Ruby (Rails)

function rails(text: string, file: string, ap: Applier) {
  const lines = text.split("\n");
  for (let i = 0; i < lines.length; i++) {
    const ct = /^\s*create_table\s+[:"']?(\w+)["']?([^\n]*?)\bdo\s*\|(\w+)\|/.exec(lines[i]!);
    const ch = /^\s*change_table\s+[:"']?(\w+)["']?[^\n]*?\bdo\s*\|(\w+)\|/.exec(lines[i]!);
    if (ct || ch) {
      const v = ct ? ct[3]! : ch![2]!;
      const cols: RawColumn[] = [];
      if (ct && !/\bid:\s*false/.test(ct[2]!)) cols.push(col("id", "bigint", false, true));
      let j = i + 1;
      for (; j < lines.length && !/^\s*end\b/.test(lines[j]!); j++) {
        const t = new RegExp(`^\\s*${v}\\.(\\w+)\\s+[:"']?(\\w+)["']?(.*)$`).exec(lines[j]!);
        if (new RegExp(`^\\s*${v}\\.timestamps\\b`).test(lines[j]!)) { cols.push(col("created_at", "datetime", false), col("updated_at", "datetime", false)); continue; }
        if (!t || /^(index|remove_index|check_constraint|foreign_key)$/.test(t[1]!)) continue;
        if (/^(references|belongs_to)$/.test(t[1]!)) { cols.push(col(`${t[2]}_id`, "fk", !/null:\s*false/.test(t[3]!))); continue; }
        cols.push(col(t[2]!, t[1]!, !/null:\s*false/.test(t[3]!), /primary_key:\s*true/.test(t[3]!)));
      }
      if (ct) ap.create({ table: ct[1]!, file, line: i + 1, columns: cols, fks: [] });
      else ap.add(ch![1]!, cols, file, i + 1);
      i = j;
      continue;
    }
    const add = /^\s*add_column\s+[:"']?(\w+)["']?\s*,\s*[:"']?(\w+)["']?\s*,\s*[:"']?(\w+)["']?(.*)$/.exec(lines[i]!);
    if (add) ap.add(add[1]!, [col(add[2]!, add[3]!, !/null:\s*false/.test(add[4]!))], file, i + 1);
    const rm = /^\s*remove_column\s+[:"']?(\w+)["']?\s*,\s*[:"']?(\w+)["']?/.exec(lines[i]!);
    if (rm) ap.remove(rm[1]!, [rm[2]!]);
    const drop = /^\s*drop_table\s+[:"']?(\w+)["']?/.exec(lines[i]!);
    if (drop) ap.delete(drop[1]!);
  }
}

// ------------------------------------------------------------------ dispatch

/** Applies the readers that recognize the file. Each one looks at a mark of its own in the text. */
export function applyOrm(text: string, file: string, ap: Applier) {
  const ext = file.slice(file.lastIndexOf(".") + 1).toLowerCase();
  if (/^[cm]?[jt]sx?$/.test(ext)) {
    if (/@(Entity|Table|Schema)\s*\(/.test(text)) decorators(text, file, ap);
    if (/\.define\(\s*["'`]\w+["'`]\s*,\s*\{|\.init\(\s*\{/.test(text) && /DataTypes?\./.test(text)) sequelize(text, file, ap);
    if (/new\s+(?:mongoose\.)?Schema\s*(?:<[^>]*>)?\s*\(/.test(text)) mongoose(text, file, ap);
    if (/\b(?:pg|mysql|sqlite|singlestore)Table\s*\(/.test(text)) drizzle(text, file, ap);
    if (/\.(createTable|alterTable|dropTable)\w*\s*\(/.test(text) || /\.schema\.table\s*\(/.test(text)) knex(text, file, ap);
  } else if (ext === "php") {
    if (/Schema::(create|table|drop)/.test(text)) laravel(text, file, ap);
    if (/(ORM\\Entity|@Entity\b|#\[Entity\b)/.test(text)) doctrine(text, file, ap);
  } else if (ext === "java" || ext === "kt") {
    if (/@Entity\b/.test(text)) jpa(text, file, ap);
  } else if (ext === "go") {
    if (/gorm/.test(text)) gorm(text, file, ap);
  } else if (ext === "py") {
    if (/\bmodels\.Model\b|\(Model\)/.test(text) && /models\.\w+Field|from django/.test(text)) django(text, file, ap);
    if (/__tablename__|\bTable\s*\(\s*["']/.test(text) && /sqlalchemy|mapped_column|Column\(/.test(text)) sqlalchemy(text, file, ap);
  } else if (ext === "rb") {
    if (/\b(create_table|change_table|add_column|remove_column|drop_table)\b/.test(text)) rails(text, file, ap);
  }
}
