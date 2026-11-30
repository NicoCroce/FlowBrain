#!/usr/bin/env node
/**
 * `pnpm bench`: corre el banco de verdad conocida, imprime precisión y recall por stack y tipo de relación, y falla
 * (código 1) si algún número bajó frente a `fixtures/banco/linea-base.json`.
 *
 *   pnpm bench                 compara con la línea de base
 *   pnpm bench --actualizar    reescribe la línea de base con esta corrida (después de mejorar, o al etiquetar más)
 *   pnpm bench --detalle       lista cada falso positivo y cada faltante
 *   pnpm bench --stack express solo esos stacks (separados por coma)
 *   pnpm bench --markdown      solo las tablas, para pegar en el README
 *   pnpm bench --golden        reescribe el golden de punta a punta (`fixtures/banco/<stack>/golden-mcp.json`)
 */
import { correrBanco, escribirGolden, escribirLineaBase, goldenDelBanco, leerLineaBase, leyendaTipos, tablaMarkdown } from "./index.js";
import { mejoras, regresiones } from "./comparar.js";
import { TIPOS } from "./verdad.js";

const args = process.argv.slice(2);
const tiene = (f: string) => args.includes(f);
const valor = (f: string) => {
  const i = args.indexOf(f);
  return i >= 0 ? args[i + 1] : undefined;
};

const solo = valor("--stack")?.split(",").filter(Boolean);
if (tiene("--golden")) {
  for (const g of await goldenDelBanco(solo ? { solo } : {})) {
    await escribirGolden(g.dir, g.respuestas);
    console.log(`golden: fixtures/banco/${g.stack}/golden-mcp.json (${Object.keys(g.respuestas).length} responses)`);
  }
  process.exit(0);
}
const rs = await correrBanco(solo ? { solo } : {});

if (tiene("--markdown")) {
  console.log("Without a project profile (what FlowBrain reads on its own):\n");
  console.log(tablaMarkdown(rs, "base"));
  const conPerfil = tablaMarkdown(rs, "perfil");
  if (conPerfil) console.log(`\nWith the fixture's project profile:\n\n${conPerfil}`);
  console.log(`\nPrecision / recall. Relation types:\n${leyendaTipos()}`);
  process.exit(0);
}

console.log(tablaMarkdown(rs, "base"));
const conPerfil = tablaMarkdown(rs, "perfil");
if (conPerfil) console.log(`\nwith profile:\n${conPerfil}`);

if (tiene("--detalle")) {
  for (const r of rs) {
    for (const t of TIPOS) {
      const d = r.tipos[t];
      if (!d.falsos.length && !d.faltan.length) continue;
      console.log(`\n## ${r.stack} · ${r.modo} · ${t}`);
      for (const x of d.falsos) console.log(`  + ${x}   (false positive)`);
      for (const x of d.faltan) console.log(`  - ${x}   (missing)`);
    }
    if (r.negativasAfirmadas.length) console.log(`\n## ${r.stack} · ${r.modo} · claimed relations that do not exist:\n${r.negativasAfirmadas.map((n) => `  ! ${n}`).join("\n")}`);
  }
}

if (tiene("--actualizar")) {
  if (solo) {
    console.error("\n--actualizar needs the whole bench (without --stack).");
    process.exit(2);
  }
  await escribirLineaBase(rs);
  console.log("\nbaseline updated: fixtures/banco/linea-base.json");
  process.exit(0);
}

const base = await leerLineaBase();
if (!base) {
  console.error("\nno baseline yet: run `pnpm bench --actualizar`.");
  process.exit(1);
}
const corridos = new Set(rs.map((r) => r.stack));
const filtrada = solo ? { ...base, resultados: Object.fromEntries(Object.entries(base.resultados).filter(([k]) => corridos.has(k.slice(0, k.lastIndexOf(" · "))))) } : base;
const malas = regresiones(filtrada, rs);
const negativas = rs.flatMap((r) => r.negativasAfirmadas.map((n) => `${r.stack} · ${r.modo}: ${n}`));
if (negativas.length) console.log(`\nclaimed ${negativas.length} relation(s) the bench says do not exist (counted as false positives):\n${negativas.map((n) => `  ! ${n}`).join("\n")}`);
const mejor = mejoras(filtrada, rs);
if (malas.length) {
  console.error(`\nREGRESSION against the baseline:\n${malas.map((m) => `  ✗ ${m}`).join("\n")}`);
  process.exit(1);
}
if (mejor.length) console.log(`\nchanged against the baseline (run \`pnpm bench --actualizar\` to keep it):\n${mejor.map((m) => `  ↑ ${m}`).join("\n")}`);
console.log("\nno regressions.");
