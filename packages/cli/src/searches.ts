import { existsSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { addAliasToPage, dismissSearch, emptySearches, isRegistry, loadContext, normalize, QueryError, readRegistry, readSearches, searchesFile, stringifyCanonical, switchSearches, writeAtomic, type Context, type EmptySearch } from "@flowbrain/core";
import { compileDirWithViewer } from "@flowbrain/viewer";
import { pathInside } from "./editing.js";
import { L } from "./locale.js";

/** `flowbrain searches` (dec. 397): the searches that found nothing and the aliases they suggest. Only a person accepts one. */

type Loaded = { name: string | null; root: string; ctx: Context };

/** The brains with a graph; the ones declared but not indexed have nothing to search in. */
async function brainsOf(root: string): Promise<Loaded[]> {
  const all = (await isRegistry(root)) ? (await readRegistry(root)).brains.map((b) => ({ name: b.name as string | null, root: b.root })) : [{ name: null, root }];
  const out: Loaded[] = [];
  for (const b of all) {
    const ctx = await loadContext(b.root).catch(() => null);
    if (ctx) out.push({ ...b, ctx });
  }
  return out;
}

const quoted = (s: string) => `'${s.replace(/'/g, "'\\''")}'`;
const idOf = (p: { brain: string | null; id: string }) => (p.brain ? `${p.brain}/${p.id}` : p.id);

function whyText(why: string): string {
  const [kind, detail] = [why.split(":")[0], why.slice(why.indexOf(":") + 1)];
  if (kind === "question") return L("a whole question, not a name", "es una pregunta entera, no un nombre");
  if (kind === "tie") return L(`led equally to several pieces (${detail})`, `llevó por igual a varias piezas (${detail})`);
  if (kind === "no_page") return L(`then ${detail} was opened, which has no page nor a single feature`, `después se abrió ${detail}, que no tiene página ni una única funcionalidad`);
  return L("nothing was opened afterwards", "después no se abrió nada");
}

const line = (x: EmptySearch): string[] => {
  const times = `${x.times}×`, p = x.proposal;
  if (!p) return [`  ${times} «${x.text}»: ${L("no proposal", "sin propuesta")}, ${whyText(x.why ?? "")}`];
  return [
    `  ${times} «${x.text}» → ${idOf(p)} (${p.name}), ${L("opened afterwards", "que se abrió después")}${p.opened.length === 1 && normalize(p.opened[0]!) === normalize(p.id) ? "" : `: ${p.opened.join(", ")}`}`,
    `      ${L("add it as an alias", "agregarlo como alias")}: flowbrain searches accept ${quoted(x.text)}`,
  ];
};

async function pending(root: string, env: NodeJS.ProcessEnv): Promise<{ on: boolean; found: EmptySearch[]; brains: Loaded[] }> {
  const entries = await readSearches(searchesFile(root, env));
  if (!entries?.length) return { on: entries !== null, found: [], brains: [] };
  const brains = await brainsOf(root);
  return { on: true, found: emptySearches(entries, brains), brains };
}

/** What `status` says of the log: nothing if it is off or if there is nothing to decide. */
export async function searchesNotice(root: string, env: NodeJS.ProcessEnv): Promise<string> {
  const { found } = await pending(root, env);
  if (!found.length) return "";
  const proposed = found.filter((x) => x.proposal), rest = found.length - proposed.length;
  return [
    L("Searches that found nothing:", "Búsquedas que no encontraron nada:"),
    ...proposed.flatMap(line),
    ...(rest ? [L(`  ${rest} without a proposal: flowbrain searches lists them`, `  ${rest} sin propuesta: las lista flowbrain searches`)] : []),
  ].join("\n") + "\n";
}

const USAGE = () => L("usage: flowbrain searches [on | off | accept <text> [piece] | dismiss <text>]", "uso: flowbrain searches [on | off | accept <texto> [pieza] | dismiss <texto>]");

export async function searches(root: string, args: string[], options: { json?: boolean; env: NodeJS.ProcessEnv }): Promise<string> {
  const [what, text, piece] = args;
  const file = searchesFile(root, options.env);
  if (!file) throw new QueryError("invalid_parameter", L("there is no configuration folder for this user (HOME)", "este usuario no tiene carpeta de configuración (HOME)"));
  if (what === "on" || what === "off") {
    const was = await switchSearches(file, what === "on");
    if (what === "off") return `${was ? L("Off: what it had was deleted.", "Apagado: se borró lo que tenía.") : L("It was already off.", "Ya estaba apagado.")}\n`;
    return `${was ? L("It was already on", "Ya estaba encendido") : L("On", "Encendido")}: ${L(`the MCP searches of this project that find nothing are kept in ${file}, only on this machine`, `las búsquedas del MCP en este proyecto que no encuentren nada quedan en ${file}, solo en esta máquina`)}\n`;
  }
  if (what !== undefined && what !== "accept" && what !== "dismiss") throw new QueryError("invalid_parameter", USAGE());
  if (what && !text) throw new QueryError("invalid_parameter", USAGE());
  if (what === "dismiss") {
    if (!existsSync(file)) throw new QueryError("invalid_parameter", L("the log is off", "el registro está apagado"));
    await dismissSearch(file, text!);
    return `${L(`«${text}» is not proposed again`, `«${text}» no se propone más`)}\n`;
  }
  const { on, found, brains } = await pending(root, options.env);
  if (what === "accept") {
    const known = found.find((x) => normalize(x.text) === normalize(text!));
    let target: { brain: string | null; id: string } | undefined = known?.proposal;
    if (piece) {
      const all = (brains.length ? brains : await brainsOf(root)).flatMap((b) => [...b.ctx.node.values()].filter((n) => piece === n.id || piece === `${b.name}/${n.id}`).map((n) => ({ brain: b.name, id: n.id })));
      if (all.length !== 1) throw new QueryError("unknown_node", all.length ? L(`${piece} is in several brains: ${all.map(idOf).join(", ")}`, `${piece} está en varios cerebros: ${all.map(idOf).join(", ")}`) : L(`no such piece: ${piece}`, `no existe la pieza: ${piece}`));
      target = all[0];
    }
    if (!target) throw new QueryError("invalid_parameter", L(`nothing is proposed for «${text}»; say which piece it names: flowbrain searches accept ${quoted(text!)} <piece>`, `no hay propuesta para «${text}»; decí qué pieza nombra: flowbrain searches accept ${quoted(text!)} <pieza>`));
    const b = (brains.length ? brains : await brainsOf(root)).find((x) => x.name === target.brain)!;
    const n = b.ctx.node.get(target.id)!;
    if (!n.page || !/\.md$/.test(n.page)) throw new QueryError("invalid_parameter", L(`${n.id} has no page to write the alias in; choose its feature`, `${n.id} no tiene una página donde escribir el alias; elegí su funcionalidad`));
    const alias = piece ? text!.replace(/\s+/g, " ").trim() : known!.proposal!.alias;
    const page = await pathInside(b.root, n.page), before = await readFile(page, "utf8");
    const r = addAliasToPage(n.page, before, alias);
    if (!r.change) return `${L(`«${alias}» was already an alias of ${idOf(target)}`, `«${alias}» ya era alias de ${idOf(target)}`)}\n`;
    await writeAtomic(page, r.content);
    try {
      await compileDirWithViewer(b.root);
    } catch (e) {
      // A page that does not compile would leave the brain without updates.
      await writeAtomic(page, before);
      throw e;
    }
    return `${L(`«${alias}» is now an alias of ${idOf(target)} (${n.name}): searching it finds it. Written in ${page}`, `«${alias}» ahora es alias de ${idOf(target)} (${n.name}): al buscarlo, aparece. Escrito en ${page}`)}\n`;
  }
  if (options.json) return stringifyCanonical({ on, searches: found });
  if (!on) return `${L("The log of empty searches is off. Turn it on with: flowbrain searches on", "El registro de búsquedas vacías está apagado. Se enciende con: flowbrain searches on")}\n`;
  if (!found.length) return `${L("On. No search is still finding nothing.", "Encendido. Ninguna búsqueda sigue sin encontrar nada.")}\n`;
  const choose = found.some((x) => !x.proposal) ? [L("Without a proposal, you can say which piece it names: flowbrain searches accept <text> <piece>", "Sin propuesta, podés decir qué pieza nombra: flowbrain searches accept <texto> <pieza>")] : [];
  return `${[L("Searches that found nothing:", "Búsquedas que no encontraron nada:"), ...found.flatMap(line), ...choose].join("\n")}\n`;
}
