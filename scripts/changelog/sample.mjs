// Builds the disposable sample project for the changelog screenshots: an online shop in three repos
// (shop, catalog, shipments) copied from fixtures/repos, plus the files in scripts/changelog/sample/repos
// (a web app with routes and pages, a BFF call to catalog and a test), indexed as three brains,
// with the product pages and drafts in scripts/changelog/sample/flowbrain.
//
//   node scripts/changelog/sample.mjs <empty dir> [--cli <checkout>] [--port <n>]
//
// --cli: the FlowBrain checkout whose CLI builds and serves it (default: this repo). Use a worktree of a tag
//        to shoot an older version. Everything runs with HOME=<dir>/home, so the MCP is never registered in
//        your own Claude Code configuration. Never point this at a real project (Gloouds, gestDoc…).
// It prints the command and the .claude/launch.json entry that serve the viewer with the fake agent.
import fs from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, "../..");
const args = process.argv.slice(2);
const opt = (name, def) => { const i = args.indexOf(name); return i >= 0 ? args.splice(i, 2)[1] : def; };
const cli = path.resolve(opt("--cli", ROOT));
const port = opt("--port", "4805");
const dir = args[0] && path.resolve(args[0]);
if (!dir) { console.error("usage: node scripts/changelog/sample.mjs <empty dir> [--cli <checkout>] [--port <n>]"); process.exit(2); }
if (fs.existsSync(dir) && fs.readdirSync(dir).length) { console.error(`${dir} is not empty`); process.exit(1); }

const home = path.join(dir, "home");
const tsx = path.join(cli, "node_modules/.bin/tsx");
const main = path.join(cli, "packages/cli/src/main.ts");
const run = (argv, cwd = dir) => execFileSync(tsx, [main, ...argv], { cwd, env: { ...process.env, HOME: home }, stdio: ["ignore", "pipe", "pipe"] }).toString();
const git = (cwd, ...argv) => execFileSync("git", ["-c", "user.name=Sample", "-c", "user.email=sample@example.invalid", ...argv], { cwd, stdio: "ignore" });

fs.mkdirSync(home, { recursive: true });
for (const repo of ["shop", "catalog", "shipments"]) {
  const to = path.join(dir, "repos", repo);
  fs.cpSync(path.join(ROOT, "fixtures/repos", repo), to, { recursive: true });
  const extra = path.join(HERE, "sample/repos", repo);
  if (fs.existsSync(extra)) fs.cpSync(extra, to, { recursive: true });
  fs.writeFileSync(path.join(to, ".gitignore"), "node_modules\ncoverage\n");
  git(to, "init", "-q", "-b", "main"); git(to, "add", "-A"); git(to, "commit", "-q", "-m", "init");
}
// Branches to review in «Changes»: sample/branches/<repo>/<type>-<name> is what each one changes over main.
for (const repo of fs.readdirSync(path.join(HERE, "sample/branches"))) {
  const to = path.join(dir, "repos", repo);
  for (const name of fs.readdirSync(path.join(HERE, "sample/branches", repo))) {
    git(to, "switch", "-q", "-c", name.replace("-", "/"), "main");
    fs.cpSync(path.join(HERE, "sample/branches", repo, name), to, { recursive: true });
    git(to, "add", "-A"); git(to, "commit", "-q", "-m", "Pay in installments");
    git(to, "switch", "-q", "main");
  }
}
console.log(run(["install", "--bin", path.join(home, "bin"), "--repos", "repos", "--split"]).trim().split("\n").slice(-3).join("\n"));
// install proposes feature drafts from the screens (e.g. Checkout); the sample brings its own pages and drafts instead.
for (const brain of ["catalog", "shipments", "shop"]) fs.rmSync(path.join(dir, ".flowbrain", brain, "_drafts", "product"), { recursive: true, force: true });
fs.cpSync(path.join(HERE, "sample/flowbrain"),path.join(dir, ".flowbrain"), { recursive: true });
// A brain that brings its own extractors (e.g. table columns) is indexed again so they run.
for (const brain of ["catalog", "shipments", "shop"])
  if (fs.existsSync(path.join(dir, ".flowbrain", brain, "extractors"))) run(["index", path.join("repos", brain), "--brain", brain]);
for (const brain of ["catalog", "shipments", "shop"]) run(["compile", "--brain", brain]);

const agent = path.join(HERE, "fake-agent.mjs");
const root = path.join(dir, ".flowbrain");
// flowbrain.html was written by install, before the sample's pages and extractors: write it again.
run(["viewer", "--root", root]);
console.log(`\nSample project ready in ${dir}\nServe the viewer (fake agent included):\n  HOME=${home} FLOWBRAIN_AGENT=${agent} ${tsx} ${main} viewer --serve --port ${port} --root ${root}\n`);
console.log("Or add this to .claude/launch.json and start it with the preview tools:");
console.log(JSON.stringify({ name: "changelog-sample", runtimeExecutable: tsx, runtimeArgs: [main, "viewer", "--serve", "--port", port, "--root", root], port: Number(port), env: { HOME: home, FLOWBRAIN_AGENT: agent } }, null, 2));
