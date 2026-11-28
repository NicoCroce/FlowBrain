#!/usr/bin/env node
// Stand-in for Claude Code in the changelog screenshots: the viewer runs it instead of the real agent when
// FLOWBRAIN_AGENTE points here. It costs nothing and always does the same, so the agent panel can be shot in each stage.
// It never touches the repos, only the sample brain's pages under FLOWBRAIN_ROOT.
//   - A request that mentions apps/web/src/api/productos.ts or carrito.ts (assign files): adds productos.ts to
//     feat-producto and carrito.ts to feat-checkout, and reports App.tsx and main.tsx as unresolved, with a reason.
//   - Any other request: leaves a new draft, tienda/_drafts/product/feat-pagos-webhook.md.
// FAKE_AGENT_WAIT: milliseconds it «works» before answering (default 20000), to shoot the Working stage.
import { writeFileSync, readFileSync, mkdirSync, existsSync } from "node:fs";
import { join } from "node:path";

const args = process.argv.slice(2);
if (args[0] === "--version") { console.log("9.9.9 (Claude Code)"); process.exit(0); }
const prompt = args.join(" ");
await new Promise((r) => setTimeout(r, Number(process.env.FAKE_AGENT_WAIT ?? 20000)));
const root = process.env.FLOWBRAIN_ROOT || "";
const addCode = (feat, ref) => {
  const p = join(root, "tienda", "product", feat + ".md");
  if (!existsSync(p)) return;
  const s = readFileSync(p, "utf8");
  if (!s.includes(ref)) writeFileSync(p, s.replace(/codigo:\n/, "codigo:\n  - " + ref + "\n"));
};
let result;
if (prompt.includes("apps/web/src/api/productos.ts") || prompt.includes("apps/web/src/api/carrito.ts")) {
  addCode("feat-producto", "repo-tienda:apps/web/src/api/productos.ts");
  addCode("feat-checkout", "repo-tienda:apps/web/src/api/carrito.ts");
  result = 'Assigned 2 files.\n\n```flowbrain-pending\n[{"ref": "repo-tienda:apps/web/src/App.tsx", "reason": "It is the router of the whole web app: it belongs to several features, so a person should decide whether it is shared code."}, {"ref": "repo-tienda:apps/web/src/main.tsx", "reason": "It only sets the page title; nothing ties it to a feature."}]\n```';
} else {
  const dir = join(root, "tienda", "_drafts", "product");
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, "feat-pagos-webhook.md"), "---\nid: feat-pagos-webhook\ntipo: feat\nnombre: Payment confirmation\nresumen: The payment gateway confirms or rejects a pending payment.\naliases: [webhooks]\ncodigo:\n  - repo-tienda:apps/payments/src/routes/webhooks.ts\n---\n# Payment confirmation\n\nThe gateway calls the store when a pending payment is approved or rejected.\n");
  result = "Left a draft for the payment confirmation feature.";
}
console.log(JSON.stringify({ type: "result", subtype: "success", is_error: false, result, total_cost_usd: 0.012 }));
