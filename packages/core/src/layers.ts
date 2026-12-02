/**
 * The architecture layer of a piece of code (dec. 280): controller or route (`entry`), service or use case (`logic`),
 * entity or type (`domain`), repository or adapter (`data`), interface component (`interface`). It is not the depth (how
 * many calls there are from the start of the question): they are two distinct axes with distinct names.
 * There is a single entry point, `layerOf(file, symbol?)`. It first asks the registered project sources
 * (`registerLayerSource`: the project profile of phase 3, dec. 261, which declares each repo's own layers); if none
 * answers, it comes from the naming convention (`layerByConvention`: file suffix and, failing that, the deepest folder
 * that matches). What cannot be determined stays `no_layer`, in view and counted in fidelity: it is never forced into a
 * layer.
 */
export type Layer = "entry" | "logic" | "domain" | "data" | "interface" | "no_layer";
/** In flow order: from interface and entry towards data. `no_layer` last. */
export const LAYERS: readonly Layer[] = ["interface", "entry", "logic", "domain", "data", "no_layer"];
export const NO_LAYER: Layer = "no_layer";
/** English names for the MCP and CLI responses (the keys are those of `Layer`). */
export const LAYER_TXT: Record<Layer, string> = {
  interface: "interface (components, views)",
  entry: "entry (controllers, routes, resolvers)",
  logic: "logic (services, use cases, handlers)",
  domain: "domain (entities, models, types)",
  data: "data (repositories, clients, adapters)",
  no_layer: "no layer (could not be determined)",
};

const SUFFIXES: Array<[RegExp, Layer]> = [
  [/[.-](controller|resolver|routes?|router|gateway)\.[^.]+$|Controller\.php$|(^|\/)route\.[cm]?[jt]sx?$/i, "entry"],
  [/[.-](service|use-?case|interactor|command|handler|saga|job|listener|action)\.[^.]+$|(Service|Action|Job|Listener)\.php$/i, "logic"],
  [/[.-](repository|repo|dao|sql|migration|client|adapter|api)\.[^.]+$|Repository\.php$/i, "data"],
  [/[.-](entity|model|vo|value-object|aggregate|enum|types?)\.[^.]+$|(^|\/)(types?|models?|entities)\.[^./]+$/i, "domain"],
  [/\.(tsx|jsx|vue|svelte|blade\.php|twig)$/i, "interface"],
];
const FOLDERS: Array<[RegExp, Layer]> = [
  [/^(controllers?|routes?|resolvers?|endpoints?)$/i, "entry"],
  [/^(services?|application|use-?cases?|usecases|actions|commands|queries|hooks|store|stores|slices|state|jobs|listeners)$/i, "logic"],
  [/^(domain|domains|entities|entity|models?|value-?objects?|types|enums)$/i, "domain"],
  [/^(repositor(y|ies)|persistence|infrastructure|infra|db|database|migrations|dao|api|clients?|adapters|integrations|external)$/i, "data"],
  [/^(components?|pages?|views?|screens?|ui|layouts?|templates|resources)$/i, "interface"],
];

/** The layer by naming convention, of a path relative to the repo (without `repo:`). */
export function layerByConvention(path: string): Layer {
  for (const [re, c] of SUFFIXES) if (re.test(path)) return c;
  const folders = path.split("/").slice(0, -1).reverse();
  for (const d of folders) for (const [re, c] of FOLDERS) if (re.test(d)) return c;
  return NO_LAYER;
}

/** A piece of code whose layer is asked for. `repo` is null if the asker does not know it. */
export interface CodePiece {
  repo: string | null;
  path: string;
  symbol?: string | undefined;
}

/**
 * A project's own layer source. It answers the layer of a piece, or `undefined` if it says nothing about it (and then the
 * next one is asked, and finally the convention). `null` or `no_layer` is an answer: "this piece has no layer".
 */
export interface LayerSource {
  /** Who declares it (`profile`, the name of a file…): it comes out in `layerOrigin`. */
  name: string;
  layer(piece: CodePiece): Layer | null | undefined;
}

const sources: LayerSource[] = [];

/** Registers a project layer source (it goes before the ones already registered). Returns how to remove it. */
export function registerLayerSource(f: LayerSource): () => void {
  sources.unshift(f);
  return () => {
    const i = sources.indexOf(f);
    if (i >= 0) sources.splice(i, 1);
  };
}

function piece(file: string, symbol?: string): CodePiece {
  // `repo:path` or just `path`: a repo carries no `/` and a relative path carries no `:` before the first `/`.
  const i = file.indexOf(":"), b = file.indexOf("/");
  const withRepo = i > 0 && (b < 0 || i < b);
  return { repo: withRepo ? file.slice(0, i) : null, path: withRepo ? file.slice(i + 1) : file, ...(symbol ? { symbol: symbol } : {}) };
}

/** Where a piece's layer comes from: the name of the project source that answered, or `convention`. */
export function layerOrigin(file: string, symbol?: string): string {
  const p = piece(file, symbol);
  for (const f of sources) if (f.layer(p) !== undefined) return f.name;
  return "convencion";
}

/**
 * The single entry point: the layer of a file (`repo:path` or `path`) or of a symbol of it. First the project sources; if
 * none answers, the naming convention; if not even that, `no_layer`.
 */
export function layerOf(file: string, symbol?: string): Layer {
  const p = piece(file, symbol);
  for (const f of sources) {
    const c = f.layer(p);
    if (c === undefined) continue;
    return c === null || !LAYERS.includes(c) ? NO_LAYER : c;
  }
  return layerByConvention(p.path);
}

/** Counts per layer, in the order of `LAYERS` and only those that appear. */
export function countByLayer(layers: Iterable<Layer>): Partial<Record<Layer, number>> {
  const m = new Map<Layer, number>();
  for (const c of layers) m.set(c, (m.get(c) ?? 0) + 1);
  const out: Partial<Record<Layer, number>> = {};
  for (const c of LAYERS) if (m.has(c)) out[c] = m.get(c)!;
  return out;
}

/** Layers the profile of each repo declares (dec. 285), as they ended up in `_build/files/<repo>.json` (`layers`). */
const profileLayers = new Map<string, { files: Record<string, Layer>; symbols: Record<string, Layer> }>();
let removeProfileSource: (() => void) | null = null;

/**
 * Registers (or, with `undefined`, forgets) the layers the project profile declares for a repo. A single source reads
 * them, `profile`, which goes before the convention: a piece the profile does not name continues by convention.
 */
export function registerProfileLayers(repo: string, layers: { files: Record<string, Layer>; symbols: Record<string, Layer> } | undefined): void {
  if (layers && (Object.keys(layers.files).length || Object.keys(layers.symbols).length)) profileLayers.set(repo, layers);
  else profileLayers.delete(repo);
  if (profileLayers.size && !removeProfileSource) {
    removeProfileSource = registerLayerSource({
      name: "profile",
      layer: (p) => {
        const repos = p.repo ? [p.repo] : [...profileLayers.keys()];
        for (const r of repos) {
          const c = profileLayers.get(r);
          if (!c) continue;
          const s = p.symbol ? c.symbols[`${p.path}#${p.symbol}`] : undefined;
          if (s) return s;
          if (c.files[p.path]) return c.files[p.path];
        }
        return undefined;
      },
    });
  } else if (!profileLayers.size && removeProfileSource) {
    removeProfileSource();
    removeProfileSource = null;
  }
}
