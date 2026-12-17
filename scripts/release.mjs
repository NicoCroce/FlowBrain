// `pnpm release [patch|minor|major|x.y.z] [--dry-run]`: publishes @nicocroce/flowbrain from main and leaves the tag
// vX.Y.Z. `pnpm release x.y.z --promote [--dry-run]`: moves a version published on `next` to `latest`.
// `pnpm release x.y.z --from <commit> [--prepare|--dry-run]`: publishes a version cut at a commit earlier than HEAD. It
// builds the branch `release/vX.Y.Z` (the cut plus a "Version X.Y.Z" commit with the version and the CHANGELOG up to
// that
// version) in a temporary worktree, so the main checkout is not touched, and publishes, tags and pushes from there. Two
// channels (dec. 299): it is published on `next` and, after testing it (`npx -y @nicocroce/flowbrain@next`), it is
// promoted
// to `latest` with `pnpm release x.y.z --promote`. Publishing requires green CI for the commit being published (or the
// cut, with --from): without `gh` or a green run, it does not publish. With --from, `--no-ci` publishes a cut that has
// no
// green run anyway (dec. 316): it says so very visibly and the only thing that checks it is typecheck, tests and build
// on this machine. Each step checks whether it is already done (version on npm, local tag, tag on origin), so it can be
// repeated if something fails
// halfway. Versions go in order: it does not publish one lower than the latest on npm nor skip one in the CHANGELOG.
import { spawnSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { VERSIONS } from "./changelog/content.mjs";

/** Next version: patch, minor, major or an explicit one (x.y.z); without a request, the current one. */
export function nextVersion(current, requested) {
  if (!requested) return current;
  if (/^\d+\.\d+\.\d+$/.test(requested)) return requested;
  const [ma, mi, pa] = current.split(".").map(Number);
  if (requested === "patch") return `${ma}.${mi}.${pa + 1}`;
  if (requested === "minor") return `${ma}.${mi + 1}.0`;
  if (requested === "major") return `${ma + 1}.0.0`;
  throw new Error(`no entiendo la versión "${requested}": usá patch, minor, major o x.y.z`);
}

/** A version's notes in the CHANGELOG (what is under `## x.y.z` up to the next version), or null. */
export function notesOf(changelog, version) {
  const lines = changelog.split("\n");
  const i = lines.findIndex((l) => new RegExp(`^## ${version.replace(/\./g, "\\.")}(\\s|$)`).test(l));
  if (i < 0) return null;
  const end = lines.findIndex((l, j) => j > i && l.startsWith("## "));
  return lines.slice(i + 1, end < 0 ? undefined : end).join("\n").trim();
}

/** The HTML the visual changelog uses, as the Markdown of a GitHub release. */
const toMarkdown = (html) =>
  html
    .replace(/<\/p>\s*<p>/g, "\n\n")
    .replace(/<\/?(?:strong|b)>/g, "**")
    .replace(/<\/?(?:em|i)>/g, "_")
    .replace(/<\/?code>/g, "`")
    .replace(/<li>/g, "\n- ")
    .replace(/<a [^>]*href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/g, "[$2]($1)")
    .replace(/<[^>]+>/g, "")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&")
    .trim();

/**
 * What GitHub says of a version (its tag and its release), in English: its entry in the visual changelog, which has both
 * languages (the package's CHANGELOG is in Spanish). `null` without an entry.
 */
export function englishNotes(version, versions = VERSIONS) {
  const v = versions.find((x) => x.v === version);
  if (!v) return null;
  return [
    toMarkdown(v.summary.en),
    ...(v.note ? [`> ${toMarkdown(v.note.en)}`] : []),
    ...v.features.map((f) => `## ${toMarkdown(f.title.en)}\n\n${toMarkdown(f.body.en)}`),
    `With screenshots: https://nicocroce.github.io/FlowBrain/changelog/#v${version.replaceAll(".", "-")}`,
  ].join("\n\n");
}

/** The notes for GitHub. Without them nothing is published: it is checked before starting. */
function githubNotes(version) {
  const notes = englishNotes(version);
  if (notes === null) throw new Error(`scripts/changelog/content.mjs no tiene la ${version}: escribí su entrada (/release-changelog ${version}) antes de publicar; la release de GitHub sale de ahí, en inglés`);
  return notes;
}

const isStable = (v) => /^\d+\.\d+\.\d+$/.test(v);

/** Compares two x.y.z versions: negative if a < b, 0 if equal, positive if a > b. */
export function compareVersions(a, b) {
  const [x, y] = [a, b].map((v) => v.split(".").map(Number));
  for (let i = 0; i < 3; i++) if (x[i] !== y[i]) return x[i] - y[i];
  return 0;
}

/** The versions (x.y.z) that have a `## x.y.z` section in the CHANGELOG, in the order they appear. */
export function changelogVersions(changelog) {
  return [...changelog.matchAll(/^## (\d+\.\d+\.\d+)(?=\s|$)/gm)].map((m) => m[1]);
}

/** The CHANGELOG without the sections of versions later than `version` (what existed when it was published). */
export function changelogTo(changelog, version) {
  const blocks = changelog.split(/^(?=## )/m);
  const kept = blocks.filter((b) => {
    const v = /^## (\d+\.\d+\.\d+)(?=\s|$)/.exec(b)?.[1];
    return !v || compareVersions(v, version) <= 0;
  });
  return kept.join("");
}

/**
 * Why `version` cannot be published now, or null if it can. One already published can (to continue with the tag); one
 * lower than npm's latest stable cannot; and the CHANGELOG ones in between must be published first.
 */
export function orderProblem(version, publishedVersions, changelogVersionList) {
  if (publishedVersions.includes(version)) return null;
  const stable = publishedVersions.filter(isStable).sort(compareVersions);
  const last = stable.at(-1);
  if (last && compareVersions(version, last) < 0)
    return `${version} es menor que la última publicada en npm (${last}): npm la marcaría como latest y los que actualicen bajarían de versión`;
  const missing = changelogVersionList
    .filter((v) => (!last || compareVersions(v, last) > 0) && compareVersions(v, version) < 0 && !publishedVersions.includes(v))
    .sort(compareVersions);
  if (missing.length) return `antes hay que publicar ${missing.join(", ")} (están en el CHANGELOG y van antes que ${version})`;
  return null;
}

/** The channel (dist-tag) a new version is published to: never straight to `latest`. */
export const NEW_CHANNEL = "next";
/** The CI workflow that must be green to publish. */
export const WORKFLOW_CI = "ci.yml";

/**
 * What the CI says about commit `sha`, from the runs of `gh run list --json headSha,status,conclusion,databaseId`.
 * `green`: the commit's latest run finished well; `roja`: it finished badly; `running`: it has not finished;
 * `no_run`: there is none.
 */
export function ciVerdict(runs, sha) {
  const ofCommit = (runs ?? []).filter((c) => c.headSha === sha).sort((a, b) => (b.databaseId ?? 0) - (a.databaseId ?? 0));
  const last = ofCommit[0];
  if (!last) return { status: "no_run", detail: `no hay corridas de ${WORKFLOW_CI} para ${sha.slice(0, 7)}: pusheá el commit y esperá la CI` };
  if (last.status !== "completed") return { status: "running", detail: `la CI de ${sha.slice(0, 7)} todavía corre (${last.status})` };
  if (last.conclusion === "success") return { status: "green", detail: `CI verde para ${sha.slice(0, 7)}` };
  return { status: "roja", detail: `la CI de ${sha.slice(0, 7)} terminó en ${last.conclusion}: arreglala antes de publicar` };
}

/**
 * Why `version` cannot be promoted to `latest`, or null if it can. It must be published, cannot be lower than the
 * current `latest` (those who update would go down) and, if it already is the `latest`, there is nothing to do (`ya:
 * true`).
 */
export function promotionProblem(version, publishedVersions, distTags) {
  if (!publishedVersions.includes(version)) return { reason: `${version} no está publicada en npm: primero pnpm release ${version} (va a ${NEW_CHANNEL})` };
  const latest = distTags?.latest;
  if (latest === version) return { reason: `${version} ya es latest`, already: true };
  if (latest && compareVersions(version, latest) < 0) return { reason: `${version} es menor que la latest actual (${latest}): los que actualicen bajarían de versión` };
  return null;
}

/** The branch of a version published from a cut. */
export const releaseBranch = (version) => `release/v${version}`;

/** The arguments: requested version, cut (`--from x` or `--from=x`) and modes. */
export function readArguments(args) {
  const fromIndex = args.findIndex((a) => a === "--from" || a.startsWith("--from="));
  let fromCommit = null;
  const rest = [...args];
  if (fromIndex >= 0) {
    if (args[fromIndex].includes("=")) fromCommit = args[fromIndex].split("=")[1];
    else {
      fromCommit = args[fromIndex + 1];
      rest.splice(fromIndex + 1, 1);
    }
    if (!fromCommit || fromCommit.startsWith("--")) throw new Error("--from necesita un commit: pnpm release x.y.z --from <commit>");
  }
  const requested = rest.find((a) => !a.startsWith("--"));
  const dry = args.includes("--dry-run");
  const prepare = args.includes("--prepare");
  const promoteVersion = args.includes("--promote");
  const noCi = args.includes("--no-ci");
  if (noCi && !fromCommit) throw new Error("--no-ci es para --from: pnpm release x.y.z --from <commit> --no-ci");
  if (promoteVersion && (fromCommit || prepare)) throw new Error("--promote va solo: pnpm release x.y.z --promote [--dry-run]");
  if (promoteVersion && !/^\d+\.\d+\.\d+$/.test(requested ?? "")) throw new Error("con --promote, la versión va explícita: pnpm release x.y.z --promote");
  if (fromCommit && !/^\d+\.\d+\.\d+$/.test(requested ?? "")) throw new Error("con --from, la versión va explícita: pnpm release x.y.z --from <commit>");
  if (prepare && !fromCommit) throw new Error("--prepare es para --from: pnpm release x.y.z --from <commit> --prepare");
  return { request: requested, from: fromCommit, dry, prepare, promote: promoteVersion, noCi };
}

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const PKG_REL = "packages/flowbrain";
const pkgDir = join(root, PKG_REL);
const pkgPath = join(pkgDir, "package.json");
const changelogPath = join(pkgDir, "CHANGELOG.md");

function run(cmd, args, { cwd = root, show: show = true, tolerate: tolerate = false } = {}) {
  const r = spawnSync(cmd, args, { cwd, stdio: show ? "inherit" : "pipe", encoding: "utf8" });
  if (r.status !== 0 && !tolerate) {
    if (!show) process.stderr.write(r.stderr ?? "");
    throw new Error(`falló: ${cmd} ${args.join(" ")}`);
  }
  return { ok: r.status === 0, output: (r.stdout ?? "").trim() };
}
const git = (...args) => run("git", args, { show: false }).output;
const gitIn = (cwd, ...args) => run("git", args, { cwd, show: false }).output;
const gitOk = (...args) => run("git", args, { show: false, tolerate: true }).ok;
const inNpm = (name, version) => run("npm", ["view", `${name}@${version}`, "version"], { show: false, tolerate: true }).output === version;
const publishedInNpm = (name) => {
  const r = run("npm", ["view", name, "versions", "--json"], { show: false, tolerate: true });
  if (!r.ok) return [];
  const v = JSON.parse(r.output || "[]");
  return Array.isArray(v) ? v : [v];
};
const distTagsInNpm = (name) => {
  const r = run("npm", ["view", name, "dist-tags", "--json"], { show: false, tolerate: true });
  return r.ok ? JSON.parse(r.output || "{}") : {};
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** The commit's CI: what `gh` says (without `gh` it cannot be known, and without knowing it does not publish). */
function ciOf(sha) {
  if (!run("gh", ["--version"], { show: false, tolerate: true }).ok) return { status: "no_gh", detail: "falta gh (GitHub CLI) para ver la CI del commit: instalalo y hacé gh auth login" };
  const r = run("gh", ["run", "list", "--workflow", WORKFLOW_CI, "--commit", sha, "--json", "headSha,status,conclusion,databaseId", "--limit", "20"], { show: false, tolerate: true });
  if (!r.ok) return { status: "no_gh", detail: "gh no pudo listar las corridas de la CI (¿gh auth login?)" };
  return ciVerdict(JSON.parse(r.output || "[]"), sha);
}

/** Waits for the commit's CI (up to 40 minutes): publishing requires it to be green. */
async function requireGreenCi(sha, { dry }) {
  step(`CI de ${sha.slice(0, 7)}`);
  let v = ciOf(sha);
  if (dry) return console.log(`  ${v.detail}${v.status === "green" ? "" : " (sin --dry-run, no se publicaría)"}`);
  const deadline = Date.now() + 40 * 60_000;
  while (v.status === "running" || v.status === "no_run") {
    if (Date.now() > deadline) throw new Error(`${v.detail} después de 40 minutos: volvé a correr cuando termine`);
    process.stdout.write(".");
    await sleep(20_000);
    v = ciOf(sha);
  }
  if (v.status !== "green") throw new Error(v.detail);
  console.log(`  ${v.detail}`);
}
/**
 * Publish a cut without requiring green CI (`--no-ci`, dec. 316): shows how that commit's CI stands and says what is
 * the only thing that checks it. For cuts that never had a run (CI runs only for each push's tip).
 */
function warnNoCi(sha, { dry }) {
  step(`CI de ${sha.slice(0, 7)} (--no-ci)`);
  const v = ciOf(sha);
  if (v.status === "green") return console.log(`  ${v.detail}: --no-ci no hacía falta`);
  console.log(`  ⚠ ${v.detail}`);
  console.log(`  ⚠ ${dry ? "Se publicaría" : "Se publica"} igual, sin CI verde: lo único que comprueba este corte es typecheck, tests y build en esta máquina (no en Linux ni en las otras versiones de Node).`);
}
const step = (t) => console.log(`\n▸ ${t}`);

/** Repo in order: on main, without changes (except what is allowed) and without origin/main commits missing. */
function checkMain({ allowChangelog }) {
  if (git("rev-parse", "--abbrev-ref", "HEAD") !== "main") throw new Error("estás fuera de main: cambiá a main para publicar");
  const dirtyFiles = git("status", "--porcelain").split("\n").filter(Boolean)
    .filter((l) => !(allowChangelog && l.endsWith(`${PKG_REL}/CHANGELOG.md`)))
    // An untracked file outside packages/ (a screenshot at the root) is not part of the package: it does not block.
    .filter((l) => !(l.startsWith("?? ") && !l.slice(3).startsWith("packages/")));
  if (dirtyFiles.length) throw new Error(`hay cambios sin commitear:\n${dirtyFiles.join("\n")}\nCommitealos (o descartalos) antes de publicar: el paquete se arma con lo que hay en disco.`);
  git("fetch", "-q", "origin", "main");
  if (git("rev-list", "--count", "HEAD..origin/main") !== "0") throw new Error("origin/main tiene commits que no tenés: hacé git pull --ff-only");
}

/** Waits for npm to finish processing the version: retrying `npm publish` in that window gives E409. */
async function waitForNpm(name, version, retry) {
  step("Esperando que npm termine de procesar la versión");
  const deadline = Date.now() + 15 * 60_000;
  while (!inNpm(name, version)) {
    if (Date.now() > deadline) throw new Error(`npm no muestra ${version} después de 15 minutos. No vuelvas a publicar: esperá y corré de nuevo \`${retry}\` para crear el tag.`);
    process.stdout.write(".");
    await sleep(15_000);
  }
  console.log(` ${name}@${version} disponible.`);
}

/** Annotated tag with the notes at `commit`, tag push and a GitHub release if `gh` is present. */
function tagAndRelease({ name, version, notes, commit, tagLocal, remoteTag }) {
  const tag = `v${version}`;
  if (!tagLocal) {
    step(`Tag ${tag}`);
    run("git", ["tag", "-a", tag, commit, "-m", `${name} ${version}\n\n${notes}`]);
  }
  if (!remoteTag) {
    step(`Push del tag ${tag}`);
    run("git", ["push", "-q", "origin", `refs/tags/${tag}`]);
  }
  if (run("gh", ["--version"], { show: false, tolerate: true }).ok) {
    const exists = run("gh", ["release", "view", tag], { show: false, tolerate: true }).ok;
    if (!exists) {
      step(`Release ${tag} en GitHub`);
      const r = run("gh", ["release", "create", tag, "--verify-tag", "--title", `${name} ${version}`, "--notes", notes], { tolerate: true });
      if (!r.ok) console.log("  No pude crear la release (el tag sí quedó). Se puede crear a mano desde GitHub.");
    }
  }
}

async function publishFromMain({ request: requested, dry }) {
  checkMain({ allowChangelog: true });

  // Version and CHANGELOG.
  const pkg = JSON.parse(readFileSync(pkgPath, "utf8"));
  const version = nextVersion(pkg.version, requested);
  const tag = `v${version}`;
  const changelog = readFileSync(changelogPath, "utf8");
  const notes = notesOf(changelog, version);
  if (notes === null) throw new Error(`${PKG_REL}/CHANGELOG.md no tiene "## ${version}": agregá qué cambia en esta versión y volvé a correr`);
  const github = githubNotes(version);
  const order = orderProblem(version, publishedInNpm(pkg.name), changelogVersions(changelog));
  if (order && !dry) throw new Error(order);
  if (order) console.log(`⚠ Todavía no se puede publicar: ${order}.`);
  const isPublished = inNpm(pkg.name, version);
  const tagLocal = git("tag", "--list", tag) === tag;
  const remoteTag = git("ls-remote", "--tags", "origin", `refs/tags/${tag}`) !== "";
  console.log(`${pkg.name} ${pkg.version} → ${version}`);
  console.log(`  npm: ${isPublished ? "ya publicada" : "falta publicar"} · tag ${tag}: ${remoteTag ? "ya está en GitHub" : tagLocal ? "local, falta subirlo" : "falta crearlo"}`);
  if (isPublished && remoteTag) return console.log("\nNada que hacer: esa versión ya está publicada y con su tag.");
  if (dry) {
    await requireGreenCi(git("rev-parse", "HEAD"), { dry: true });
    return console.log(`\n(--dry-run: no se cambió nada; se publicaría en el canal ${NEW_CHANNEL})`);
  }

  // Version commit (if it changed) and push, so GitHub has what is published (npm's README uses its images).
  if (version !== pkg.version || git("status", "--porcelain", "--", PKG_REL)) {
    step(`Commit de la versión ${version}`);
    pkg.version = version;
    writeFileSync(pkgPath, JSON.stringify(pkg, null, 2) + "\n");
    run("git", ["add", pkgPath, changelogPath]);
    run("git", ["commit", "-q", "-m", `Version ${version}`]);
  }
  step("Push de main");
  run("git", ["push", "-q", "origin", "main"]);

  if (!isPublished) {
    // The CI of the commit being published, green: without that nothing goes out to npm.
    await requireGreenCi(git("rev-parse", "HEAD"), { dry: false });
    step(`npm publish --tag ${NEW_CHANNEL} (corre typecheck, tests y build; después te pide el 2FA)`);
    run("npm", ["publish", "--tag", NEW_CHANNEL], { cwd: pkgDir });
    await waitForNpm(pkg.name, version, `pnpm release ${version}`);
  }
  tagAndRelease({ name: pkg.name, version, notes: github, commit: "HEAD", tagLocal, remoteTag });
  console.log(`\nListo: ${pkg.name}@${version} en npm (canal ${NEW_CHANNEL}) y ${tag} en GitHub.\nProbala con: npx -y ${pkg.name}@${NEW_CHANNEL} --version\nY promovela a latest: pnpm release ${version} --promote`);
  console.log(CHANGELOG_VISUAL(version));
}

async function publishFromCut({ request: version, from: fromCommit, dry, prepare, noCi }) {
  checkMain({ allowChangelog: false });
  const tag = `v${version}`;
  const branch = releaseBranch(version);
  const retry = `pnpm release ${version} --from ${fromCommit}${noCi ? " --no-ci" : ""}`;

  // The cut must be a commit on main; main's CHANGELOG must have the version.
  if (!gitOk("rev-parse", "--verify", "-q", `${fromCommit}^{commit}`)) throw new Error(`no encuentro el commit ${fromCommit}`);
  const cut = git("rev-parse", `${fromCommit}^{commit}`);
  if (!gitOk("merge-base", "--is-ancestor", cut, "HEAD")) throw new Error(`${fromCommit} no es un commit de main`);
  const changelog = readFileSync(changelogPath, "utf8");
  const notes = notesOf(changelog, version);
  if (notes === null) throw new Error(`${PKG_REL}/CHANGELOG.md de main no tiene "## ${version}": escribila en main y commiteala antes`);
  const github = githubNotes(version);
  const name = JSON.parse(readFileSync(pkgPath, "utf8")).name;
  const publishedVersions = publishedInNpm(name);
  // Preparing or looking does not publish anything: the order is only warned about. Publishing does require it.
  const order = orderProblem(version, publishedVersions, changelogVersions(changelog));
  if (order && !(dry || prepare)) throw new Error(order);
  if (order) console.log(`⚠ Todavía no se puede publicar: ${order}.`);

  // State: branch, npm and tags.
  const branchExists = gitOk("rev-parse", "--verify", "-q", `refs/heads/${branch}`);
  if (branchExists) {
    if (git("rev-parse", `${branch}^`) !== cut) throw new Error(`la rama ${branch} ya existe pero no sale de ${fromCommit}: borrala (git branch -D ${branch}) o usá su corte`);
    const v = JSON.parse(git("show", `${branch}:${PKG_REL}/package.json`)).version;
    if (v !== version) throw new Error(`la rama ${branch} tiene la versión ${v}, no ${version}`);
  }
  const isPublished = publishedVersions.includes(version) || inNpm(name, version);
  const tagLocal = git("tag", "--list", tag) === tag;
  const remoteTag = git("ls-remote", "--tags", "origin", `refs/tags/${tag}`) !== "";
  if (tagLocal && branchExists && git("rev-parse", `${tag}^{commit}`) !== git("rev-parse", branch)) throw new Error(`el tag ${tag} no apunta a la rama ${branch}`);
  console.log(`${name} ${version} desde ${git("rev-parse", "--short", cut)} (${git("log", "-1", "--format=%s", cut).slice(0, 80)})`);
  console.log(`  rama ${branch}: ${branchExists ? "list" : "falta crearla"} · npm: ${isPublished ? "ya publicada" : "falta publicar"} · tag ${tag}: ${remoteTag ? "ya está en GitHub" : tagLocal ? "local, falta subirlo" : "falta crearlo"}`);
  if (isPublished && remoteTag) return console.log("\nNada que hacer: esa versión ya está publicada y con su tag.");
  if (isPublished && !branchExists) throw new Error(`${version} ya está en npm pero no hay rama ${branch} para tagear: creá el tag a mano en el commit que se publicó`);
  // CI runs on main: what is required green is the cut (the branch only adds the version and the CHANGELOG).
  if ((dry || prepare) && noCi) warnNoCi(cut, { dry: true });
  else if (dry || prepare) await requireGreenCi(cut, { dry: true });
  if (dry) return console.log(`\n(--dry-run: no se cambió nada; se publicaría en el canal ${NEW_CHANNEL})`);

  // Temporary worktree with the branch: the main checkout is not touched. On macOS tmpdir() is /var/… but git registers
  // the worktree with the real path (/private/var/…): it is compared with the real one.
  const dir = join(realpathSync(tmpdir()), `flowbrain-release-v${version}`);
  git("worktree", "prune");
  const registered = git("worktree", "list", "--porcelain").split("\n").includes(`worktree ${dir}`);
  if (!registered) {
    if (existsSync(dir)) throw new Error(`${dir} existe y no es un worktree de este repo: borralo y volvé a correr`);
    step(`Worktree ${dir}`);
    if (branchExists) run("git", ["worktree", "add", "-q", dir, branch]);
    else run("git", ["worktree", "add", "-q", "-b", branch, dir, cut]);
  } else if (gitIn(dir, "rev-parse", "--abbrev-ref", "HEAD") !== branch) throw new Error(`el worktree ${dir} no está en ${branch}: borralo (git worktree remove --force ${dir})`);
  // A worktree that already existed may be incomplete: the system cleans tmp by age. It goes back to what is committed.
  if (registered) run("git", ["reset", "-q", "--hard"], { cwd: dir, show: false });
  const pkgDirWorktree = join(dir, PKG_REL);

  // "Version x.y.z" commit: the version and the CHANGELOG up to that version.
  if (git("rev-parse", branch) === cut) {
    step(`Commit de la versión ${version} en ${branch}`);
    const pkgWorktree = JSON.parse(readFileSync(join(pkgDirWorktree, "package.json"), "utf8"));
    pkgWorktree.version = version;
    writeFileSync(join(pkgDirWorktree, "package.json"), JSON.stringify(pkgWorktree, null, 2) + "\n");
    writeFileSync(join(pkgDirWorktree, "CHANGELOG.md"), changelogTo(changelog, version));
    run("git", ["add", `${PKG_REL}/package.json`, `${PKG_REL}/CHANGELOG.md`], { cwd: dir });
    run("git", ["commit", "-q", "-m", `Version ${version}`], { cwd: dir });
  }
  const commit = git("rev-parse", branch);

  step("Dependencias del worktree");
  // Always from scratch: files pnpm links from its store keep their old date, the tmp cleanup deletes them from one day
  // to the next and leaves the folders, and pnpm treats a node_modules that no longer is complete as complete.
  for (const nm of [dir, ...readdirSync(join(dir, "packages")).map((p) => join(dir, "packages", p))]) rmSync(join(nm, "node_modules"), { recursive: true, force: true });
  run("pnpm", ["install", "--frozen-lockfile", "--prefer-offline", "--silent"], { cwd: dir });

  if (prepare) {
    step("Typecheck, tests y build");
    run("pnpm", ["-s", "typecheck"], { cwd: dir });
    run("pnpm", ["-s", "test"], { cwd: dir });
    run("node", ["scripts/build.mjs"], { cwd: dir });
    step("npm pack --dry-run");
    run("npm", ["pack", "--dry-run"], { cwd: pkgDirWorktree });
    return console.log(`\nPreparada: rama ${branch} (${commit.slice(0, 7)}) en ${dir}. No se publicó ni se pusheó nada.\nPara publicar: ${retry}`);
  }

  if (!isPublished) {
    if (noCi) warnNoCi(cut, { dry: false });
    else await requireGreenCi(cut, { dry: false });
    step(`npm publish --tag ${NEW_CHANNEL} (corre typecheck, tests y build; después te pide el 2FA)`);
    run("npm", ["publish", "--tag", NEW_CHANNEL], { cwd: pkgDirWorktree });
    await waitForNpm(name, version, retry);
  }
  step(`Push de la rama ${branch}`);
  run("git", ["push", "-q", "origin", `refs/heads/${branch}:refs/heads/${branch}`]);
  tagAndRelease({ name, version, notes: github, commit, tagLocal, remoteTag });
  run("git", ["worktree", "remove", "--force", dir], { tolerate: true });
  console.log(`\nListo: ${name}@${version} en npm (canal ${NEW_CHANNEL}), ${tag} en GitHub (en ${branch}).\nProbala con: npx -y ${name}@${NEW_CHANNEL} --version\nY promovela a latest: pnpm release ${version} --promote`);
  console.log(CHANGELOG_VISUAL(version));
}

/** `--promote`: moves an already published version (on `next`) to `latest`. */
function promoteVersion({ request: version, dry }) {
  const name = JSON.parse(readFileSync(pkgPath, "utf8")).name;
  const tags = distTagsInNpm(name);
  console.log(`${name} ${version} → latest · ahora: latest ${tags.latest ?? "—"}, ${NEW_CHANNEL} ${tags[NEW_CHANNEL] ?? "—"}`);
  const p = promotionProblem(version, publishedInNpm(name), tags);
  if (p?.already) return console.log(`\nNada que hacer: ${p.reason}.`);
  if (p) throw new Error(p.reason);
  if (dry) return console.log("\n(--dry-run: no se cambió nada)");
  step(`npm dist-tag add ${name}@${version} latest (te pide el 2FA)`);
  run("npm", ["dist-tag", "add", `${name}@${version}`, "latest"]);
  console.log(`\nListo: ${name}@${version} es latest.\nVerificá con: npx -y ${name}@latest --version`);
}

async function main() {
  const options = readArguments(process.argv.slice(2));
  if (options.promote) promoteVersion(options);
  else if (options.from) await publishFromCut(options);
  else await publishFromMain(options);
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  main().catch((e) => {
    console.error(`\n✗ ${e.message}`);
    process.exit(1);
  });
}

// After each version, the visual changelog (changelog/, on GitHub Pages) is updated with the repo skill
// .claude/skills/release-changelog (dec. 242): EN/ES entries, sample-project screenshots and verification.
function CHANGELOG_VISUAL(version) {
  return `Falta el changelog visual: en Claude Code, /release-changelog ${version} (o \`pnpm changelog\` después de editar scripts/changelog/content.mjs).`;
}
