#!/usr/bin/env node
// Stand-in for Claude Code in the changelog screenshots: the viewer runs it instead of the real agent when
// FLOWBRAIN_AGENT points here. It costs nothing and always does the same, so the agent panel can be shot in each stage.
// It never touches the repos, only the sample brain's pages under FLOWBRAIN_ROOT.
//   - A request that mentions apps/web/src/api/products.ts or cart.ts (assign files): adds products.ts to
//     feat-product and cart.ts to feat-checkout, and reports App.tsx and main.tsx as unresolved, with a reason.
//   - Any other request: leaves a new draft, shop/_drafts/product/feat-payments-webhook.md.
// FAKE_AGENT_WAIT: milliseconds it «works» before answering (default 20000), to shoot the Working stage.
import { writeFileSync, readFileSync, mkdirSync, existsSync } from "node:fs";
import { join } from "node:path";

const args = process.argv.slice(2);
if (args[0] === "--version") { console.log("9.9.9 (Claude Code)"); process.exit(0); }
const prompt = args.join(" ");
await new Promise((r) => setTimeout(r, Number(process.env.FAKE_AGENT_WAIT ?? 20000)));
const root = process.env.FLOWBRAIN_ROOT || "";
const addCode = (feat, ref) => {
  const p = join(root, "shop", "product", feat + ".md");
  if (!existsSync(p)) return;
  const s = readFileSync(p, "utf8");
  if (!s.includes(ref)) writeFileSync(p, s.replace(/code:\n/, "code:\n  - " + ref + "\n"));
};
let result;
if (prompt.includes("apps/web/src/api/products.ts") || prompt.includes("apps/web/src/api/cart.ts")) {
  addCode("feat-product", "repo-shop:apps/web/src/api/products.ts");
  addCode("feat-checkout", "repo-shop:apps/web/src/api/cart.ts");
  result = 'Assigned 2 files.\n\n```flowbrain-pending\n[{"ref": "repo-shop:apps/web/src/App.tsx", "reason": "It is the router of the whole web app: it belongs to several features, so a person should decide whether it is shared code."}, {"ref": "repo-shop:apps/web/src/main.tsx", "reason": "It only sets the page title; nothing ties it to a feature."}]\n```';
} else {
  const dir = join(root, "shop", "_drafts", "product");
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, "feat-payments-webhook.md"), "---\nid: feat-payments-webhook\ntype: feat\nname: Payment confirmation\nsummary: The payment gateway confirms or rejects a pending payment.\naliases: [webhooks]\ncode:\n  - repo-shop:apps/payments/src/routes/webhooks.ts\n---\n# Payment confirmation\n\nThe gateway calls the store when a pending payment is approved or rejected.\n");
  result = "Left a draft for the payment confirmation feature.";
}
console.log(JSON.stringify({ type: "result", subtype: "success", is_error: false, result, total_cost_usd: 0.012 }));
