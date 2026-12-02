// Builds the visual changelog: changelog/index.html (English) and changelog/index.es.html (Spanish) from
// scripts/changelog/content.mjs. The style lives in changelog/changelog.css (the viewer's palette).
//
//   node scripts/changelog/build.mjs           writes both pages
//   node scripts/changelog/build.mjs --check   writes nothing; fails if the pages are out of date
//
// It also fails when a screenshot used in content.mjs is missing from changelog/img/ or an image there is unused.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { UI, VERSIONS } from './content.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const OUT = path.join(ROOT, 'changelog');
const GH = 'https://github.com/NicoCroce/FlowBrain';
const NPM = 'https://www.npmjs.com/package/@nicocroce/flowbrain';

// Width and height of a WebP, read from its header (VP8X, VP8 or VP8L), so the page reserves the space before it loads.
const dims = (f) => {
  const b = fs.readFileSync(path.join(OUT, 'img', f));
  if (b.toString('ascii', 0, 4) !== 'RIFF' || b.toString('ascii', 8, 12) !== 'WEBP') throw new Error(`${f} is not a WebP`);
  const kind = b.toString('ascii', 12, 16);
  if (kind === 'VP8X') return [1 + b.readUIntLE(24, 3), 1 + b.readUIntLE(27, 3)];
  if (kind === 'VP8 ') return [b.readUInt16LE(26) & 0x3fff, b.readUInt16LE(28) & 0x3fff];
  if (kind === 'VP8L') { const n = b.readUInt32LE(21); return [1 + (n & 0x3fff), 1 + ((n >> 14) & 0x3fff)]; }
  throw new Error(`${f}: unknown WebP chunk ${kind}`);
};

const esc = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const attr = (s) => esc(s.replace(/<[^>]+>/g, '')).replace(/"/g, '&quot;');

function renderTerm(t, L) {
  const lines = t.lines[L].map((row) => {
    const [c1, t1, mid = '', c2 = '', t2 = ''] = row;
    const sp = (c, x) => (x ? (c ? `<span class="t-${c}">${esc(x)}</span>` : esc(x)) : '');
    return sp(c1, t1) + esc(mid) + sp(c2, t2);
  }).join('\n');
  return `<figure class="term"><div class="term-bar"><span></span><span></span><span></span><em>${esc(t.title[L])}</em></div><pre>${lines}</pre></figure>`;
}

function renderFig(f, L, u) {
  const cls = f.wide === true ? ' wide' : f.wide === 'narrow' ? ' narrow' : '';
  return `<figure class="shot${cls}"><a href="img/${f.src}" title="${attr(u.zoom)}"><img src="img/${f.src}" width="${dims(f.src)[0]}" height="${dims(f.src)[1]}" alt="${attr(f.alt[L])}" loading="lazy" decoding="async"></a><figcaption>${f.cap[L]}</figcaption></figure>`;
}

function render(L) {
  const u = UI[L];
  const nav = VERSIONS.map((v) => {
    const n = v.features.length;
    return `<li><a href="#v${v.v.replace(/\./g, '-')}"><span class="nv">${v.v}</span>${v.latest ? `<span class="chip on">${u.latest}</span>` : ''}<span class="nd">${v.date}</span></a></li>`;
  }).join('\n');

  const sections = VERSIONS.map((v) => {
    const id = `v${v.v.replace(/\./g, '-')}`;
    const links = [
      v.tag ? `<a class="btn" href="${GH}/releases/tag/v${v.v}">${u.release}</a>` : `<a class="btn" href="${GH}" title="${attr(u.noTag)}">${u.repo}</a>`,
      `<a class="btn" href="${NPM}/v/${v.v}">${u.npm} ${v.v}</a>`,
    ].join('');
    const feats = v.features.map((f) => `
<article class="feat" id="${id}-${f.id}">
  <h3>${f.title[L]}</h3>
  <div class="txt">${f.body[L]}</div>
  ${(f.terms || []).map((t) => renderTerm(t, L)).join('\n')}
  ${f.figs.length ? `<div class="shots">${f.figs.map((x) => renderFig(x, L, u)).join('\n')}</div>` : ''}
</article>`).join('\n');
    return `
<section class="version" id="${id}">
  <header class="vhead">
    <div class="vtitle"><h2>${v.v}</h2>${v.latest ? `<span class="chip on">${u.latest}</span>` : ''}<time datetime="${v.date}">${v.date}</time></div>
    <div class="vlinks">${links}</div>
  </header>
  <p class="summary">${v.summary[L]}</p>
  ${v.note ? `<p class="note">${v.note[L]}</p>` : ''}
  ${feats}
</section>`;
  }).join('\n');

  const logo = '<svg width="26" height="26" viewBox="0 0 24 24" fill="none" stroke="#9DB4FF" stroke-width="1.6" stroke-linecap="round" aria-hidden="true"><circle cx="6" cy="7" r="2.2"/><circle cx="18" cy="6" r="1.6"/><circle cx="12" cy="17" r="3"/><path d="M7.8 8.4l2.6 6M16.8 7.2l-3.4 7.4M8.2 7l8.2-.8"/></svg>';

  return `<!doctype html>
<html lang="${u.lang}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${u.title}</title>
<meta name="description" content="${attr(u.desc)}">
<link rel="alternate" hreflang="${u.otherLang}" href="${u.other}">
<link rel="stylesheet" href="changelog.css">
</head>
<body>
<header id="cabecera">
  <a class="marca" href="#top">${logo}<span>FlowBrain</span><span class="sub">${L === 'en' ? 'Changelog' : 'Cambios'}</span></a>
  <nav class="idioma" aria-label="Language">
    <a class="chip${L === 'en' ? ' on' : ''}" href="index.html" hreflang="en" lang="en"${L === 'en' ? ' aria-current="page"' : ''}>EN</a>
    <a class="chip${L === 'es' ? ' on' : ''}" href="index.es.html" hreflang="es" lang="es"${L === 'es' ? ' aria-current="page"' : ''}>ES</a>
  </nav>
</header>
<div class="layout" id="top">
  <aside class="indice">
    <p class="lbl">${u.versions}</p>
    <ol>
${nav}
    </ol>
    <a class="btn pri full" href="${NPM}">npm · @nicocroce/flowbrain</a>
    <a class="btn full" href="${GH}">GitHub · NicoCroce/FlowBrain</a>
  </aside>
  <main class="pagina">
    <h1>${u.h1}</h1>
    <p class="intro">${u.intro}</p>
    <p class="note">${u.sample}</p>
${sections}
    <footer class="pie"><p>${u.footer}</p><p><a href="#top">↑ ${u.back}</a></p></footer>
  </main>
</div>
</body>
</html>
`;
}


const check = process.argv.includes('--check');
let ok = true;
const used = new Set(VERSIONS.flatMap((v) => v.features.flatMap((f) => f.figs.map((x) => x.src))));
const have = new Set(fs.readdirSync(path.join(OUT, 'img')));
for (const u of used) if (!have.has(u)) { ok = false; console.error(`missing image: changelog/img/${u}`); }
for (const h of have) if (!used.has(h)) { ok = false; console.error(`unused image: changelog/img/${h}`); }
const latest = VERSIONS.filter((v) => v.latest);
if (latest.length !== 1 || latest[0] !== VERSIONS[0]) { ok = false; console.error('exactly one version, the first one, must have latest: true'); }
if (!ok) process.exit(1);
for (const L of ['en', 'es']) {
  const file = path.join(OUT, UI[L].file);
  const html = render(L);
  if (check) {
    const now = fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : '';
    if (now !== html) { ok = false; console.error(`out of date: changelog/${UI[L].file} (run pnpm changelog)`); }
  } else fs.writeFileSync(file, html);
}
if (!ok) process.exit(1);
console.log(`${check ? 'up to date' : 'written'}: changelog/index.html, changelog/index.es.html · ${VERSIONS.length} versions · ${used.size} images`);
