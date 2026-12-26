import { readdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import { loadExcluded, editLimits, LIMITS_FILE, loadArchitecture, readExtractorReports, warn, loadNotProduct, compileDir, maskSecrets, sourcesContext, type Progress, drift, filesFidelity, viewerCalls, type ViewerCalls, viewerSymbols, type ViewerCode, type Contract, type Crossing, type ConnectionSummary, type CrossTraces, type Outputs } from "@flowbrain/core";
import { renderBrainsViewer, type ViewerBrain, type ByPackage } from "./brains.js";
import { renderViewer, viewerStructure, type ViewerContract, type ViewerDrift, type ViewerFidelity } from "./viewer.js";

export * from "./viewer.js";
export * from "./map3d.js";
export * from "./brains.js";
export * from "./locale.js";
export * from "./app.js";
export * from "./app-icon.js";

/**
 * The viewer is for a person to control what the brain knows; the engine and the queries do not depend on it.
 * That is why it lives outside `core`: whoever compiles for an agent does not need it.
 */
export const VIEWER_PATH = "_build/viewer.html";

/**
 * Extra output of `compile`: the self-contained viewer. An obvious secret that reached the graph (from a hand-written
 * page; the index is already written masked and warns) is masked here too: the page never carries it in the clear.
 */
export async function viewer(s: Outputs, fidelity?: ViewerFidelity, driftOfBrain?: ViewerDrift, code?: ViewerCode | null, contracts?: ViewerContract[], calls?: ViewerCalls): Promise<Record<string, string>> {
  return { [VIEWER_PATH]: maskSecrets(renderViewer(s.graph, s.features, fidelity, driftOfBrain, code, contracts, calls)) };
}

const jsonOf = async (dir: string) => Promise.all((await readdir(dir).catch(() => [] as string[])).filter((n) => n.endsWith(".json")).sort().map((n) => readFile(join(dir, n), "utf8")));

/** Full `flowbrain compile`: graph, indexes, pages and the viewer, with the fidelity of each indexed file. */
export const compileDirWithViewer = (root: string, progress?: Progress) =>
  compileDir(root, async (s) => {
    const [files, extractions, contracts] = await Promise.all([jsonOf(join(root, "_build/files")), jsonOf(join(root, "_build/extraction")), jsonOf(join(root, "_build/contracts"))]);
    const parsed = contracts.map((c) => JSON.parse(c) as Contract);
    if (!files.length) {
      warn(progress, { stage: "viewer" });
      return { ...(await viewer(s, undefined, undefined, undefined, parsed)), [LIMITS_FILE]: "null\n" };
    }
    warn(progress, { stage: "fidelity" });
    const rules = await loadArchitecture(root);
    const ctx = { ...sourcesContext(s.graph, s.features, files, extractions, parsed), ...(rules ? { architectureRules: rules } : {}), excluded: await loadExcluded(root) };
    const notProduct = await loadNotProduct(root);
    const fidelity = { ...filesFidelity(ctx, { notProduct: notProduct }), extractors: await readExtractorReports(root), structure: viewerStructure(ctx) };
    const driftViewer = drift(ctx, { budget_tokens: null, notProduct: notProduct }) as unknown as ViewerDrift;
    warn(progress, { stage: "viewer" });
    // The rules of each file, for the notice before an edit: that hook runs in milliseconds and never loads the graph.
    return { ...(await viewer(s, fidelity, driftViewer, viewerSymbols(ctx), parsed, viewerCalls(ctx))), [LIMITS_FILE]: `${JSON.stringify(editLimits(ctx))}\n` };
  }, progress);

/** Viewer page for several brains. */
export async function brainsViewer(brains: ViewerBrain[], crossings: Crossing[], connections: ConnectionSummary[], traces?: CrossTraces, packages?: ByPackage): Promise<string> {
  return renderBrainsViewer(brains, crossings, connections, traces, packages);
}
export { GRAPH3D_JS } from "./viewer-3d.js";
export { VIEWER_IMPACT_JS } from "./viewer-impact.js";
export { LEGACY_HASH_JS } from "./viewer-map.js";
export { BRAINS_ORDER_JS } from "./brain-order.js";
