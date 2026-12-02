import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, describe, expect, it } from "vitest";
import { loadContext, compileDir, fidelity, impactOf, type Graph } from "@flowbrain/core";
import { repoEffects, writeIndex, isTestFile, index, readRepo } from "../src/index.js";

/** One synthetic repo per language in `fixtures/effects/<language>`: SDKs, libraries and third-party APIs. */
const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "../../..");
const FX = (l: string) => join(ROOT, "fixtures/effects", l);
const page = (id: string, type: string, extra: string[] = []) => ["---", `id: ${id}`, `type: ${type}`, `name: ${id}`, `summary: ${id}.`, ...extra, "---", `# ${id}`].join("\n") + "\n";
const effects = (l: string) => repoEffects(readRepo(FX(l)), { isTest: isTestFile }).map((e) => `${e.file}#L${e.line} ${e.category} ${e.service} ${e.call}${e.env ? ` [${e.env.join(",")}]` : ""}${e.classified ? "" : " (sin clasificar)"}`);

const dirs: string[] = [];
afterAll(() => Promise.all(dirs.map((d) => rm(d, { recursive: true, force: true }))));

describe("external effects: detection by language", () => {
  it("TypeScript: client in a field (nodemailer), exported (S3, Redis), injected and unclassified library", () => {
    expect(effects("ts")).toEqual([
      "src/cache.ts#L4 cache Redis redis.set [REDIS_URL]",
      // The configuration comes from the configuration module it imports, filtered by provider (not LOG_LEVEL).
      "src/mail.ts#L14 mail SMTP transporter.sendMail [SMTP_HOST,SMTP_PASS,SMTP_USER]",
      "src/notifier.ts#L6 library acme-notify client.dispatch (sin clasificar)",
      "src/storage.ts#L6 storage AWS S3 s3.send [AWS_REGION,RECEIPTS_BUCKET]",
    ]);
    // lodash, pino and axios are not effects here: utilities, logging and HTTP (which the ts-parser reads).
  });

  it("Python: boto3 per service, smtplib in a with, injected Redis and requests only outbound", () => {
    expect(effects("python")).toEqual([
      "app/cache.py#L14 cache Redis client.get",
      "app/mail.py#L11 mail SMTP server.send_message [SMTP_HOST]",
      "app/quote.py#L7 external_http quotes.bancoejemplo.com requests.get",
      // Without a host, the URL comes from an SMS provider's variable: messaging. `http://usuarios:8000` is internal.
      "app/quote.py#L16 messaging SMS_GATEWAY_URL requests.post [SMS_GATEWAY_URL]",
      "app/storage.py#L9 storage AWS S3 s3.put_object [AWS_REGION,RECEIPTS_BUCKET]",
    ]);
  });

  it("Go: net/smtp, go-redis in a struct field and net/http to an external host", () => {
    expect(effects("go")).toEqual([
      "internal/cache.go#L22 cache Redis rdb.Set [REDIS_ADDR]",
      "internal/notices.go#L11 mail SMTP smtp.SendMail",
      "internal/notices.go#L15 external_http quotes.bancoejemplo.com http.Get",
    ]);
  });

  it("Java: constructor-injected clients (JavaMailSender, S3Client) and RestTemplate", () => {
    expect(effects("java")).toEqual([
      "src/main/java/com/shop/NoticesService.java#L26 mail SMTP mailSender.send",
      "src/main/java/com/shop/NoticesService.java#L30 storage AWS S3 s3.putObject",
      "src/main/java/com/shop/NoticesService.java#L34 external_http quotes.bancoejemplo.com http.getForObject",
    ]);
  });

  it("PHP: Stripe in a property and Laravel's Mail facade (Log is not an effect)", () => {
    expect(effects("php")).toEqual(["src/Charges.php#L21 payments Stripe stripe.charges.create [STRIPE_SECRET]", "src/Charges.php#L22 mail SMTP Mail.to().send"]);
  });
});

/** Indexes the TS fixture against a brain with `svc-api` (and extra pages) and compiles. */
async function brainTs(extra: Record<string, string> = {}, extractor?: string) {
  const brain = await mkdtemp(join(tmpdir(), "brain-efectos-"));
  dirs.push(brain);
  await mkdir(join(brain, "technology"), { recursive: true });
  await mkdir(join(brain, "product"), { recursive: true });
  await writeFile(join(brain, "technology", "repo-shop.md"), page("repo-shop", "repo"));
  await writeFile(join(brain, "technology", "svc-api.md"), page("svc-api", "svc", ["lives_in: [repo-shop]", "entry_points:", "  startup: src/app.ts"]));
  await writeFile(join(brain, "product", "feat-orders.md"), page("feat-orders", "feat", ["code: [repo-shop:src]"]));
  for (const [path, txt] of Object.entries(extra)) await writeFile(join(brain, path), txt);
  if (extractor) {
    await mkdir(join(brain, "extractors", "repo-shop"), { recursive: true });
    await writeFile(join(brain, "extractors", "repo-shop", "efectos.mjs"), extractor);
  }
  const r = await index(FX("ts"), brain, { repo: "repo-shop", extractors: { approve: true } });
  await writeIndex(brain, r);
  await compileDir(brain);
  const graph = JSON.parse(await readFile(join(brain, "_build/graph.json"), "utf8")) as Graph;
  return { brain, r, graph };
}

describe("external effects: from the index to the graph", () => {
  it("each effect goes to a generated ext node, with category, configuration and the endpoint's relation", async () => {
    const { r, graph } = await brainTs();
    const ext = graph.nodes.filter((n) => n.type === "ext");
    expect(ext.map((n) => `${n.id} · ${n.name} · ${n.origin}`)).toEqual([
      "ext-acme-notify · acme-notify · parser",
      "ext-aws-s3 · AWS S3 · @aws-sdk/client-s3 · parser",
      // HTTP: an internet host that belongs to no node; and a URL that comes entirely from a provider's variable.
      "ext-bancoejemplo · quotes.bancoejemplo.com · parser",
      "ext-redis-ioredis · Redis · ioredis · parser",
      "ext-sms-gateway-url · SMS_GATEWAY_URL · HTTP · parser",
      "ext-smtp-nodemailer · SMTP · nodemailer · parser",
    ]);
    const smtp = ext.find((n) => n.id === "ext-smtp-nodemailer")!.attributes["effect"] as Record<string, unknown>;
    expect(smtp).toMatchObject({ category: "mail", dependency: "nodemailer", env: ["SMTP_HOST", "SMTP_PASS", "SMTP_USER"], classified: true, uses: [{ evidence: "repo-shop:src/mail.ts#L14", call: "transporter.sendMail" }] });
    // No outbound HTTP call stays pending: it goes to its external.
    expect(r.pending.filter((p) => p.verb === "calls")).toEqual([]);
    // A generated node has no page: drafts do not propose it as a relation.
    expect(r.edges.some((a) => a.to.startsWith("ext-"))).toBe(false);
    const rel = (d: string) => graph.edges.filter((e) => e.from === d && e.to.startsWith("ext-")).map((e) => `${e.verb} ${e.to} ${e.evidence}`);
    expect(rel("svc-api")).toContain("calls ext-smtp-nodemailer repo-shop:src/mail.ts#L14");
    expect(rel("svc-api:POST:/orders")).toEqual([
      "calls ext-acme-notify repo-shop:src/notifier.ts#L6",
      "calls ext-aws-s3 repo-shop:src/storage.ts#L6",
      "calls ext-bancoejemplo repo-shop:src/quote.ts#L4",
      "calls ext-redis-ioredis repo-shop:src/cache.ts#L4",
      "calls ext-sms-gateway-url repo-shop:src/quote.ts#L9",
      "calls ext-smtp-nodemailer repo-shop:src/mail.ts#L14",
    ]);
    expect(rel("svc-api:GET:/orders")).toEqual([]);
    // The feature neither: `impact` on the provider reaches it.
    expect(rel("feat-orders")).toContain("calls ext-smtp-nodemailer repo-shop:src/mail.ts#L14");
  });

  it("the step that calls the external has it in \"touches\", with the call and its line", async () => {
    const { brain } = await brainTs();
    const ctx = await loadContext(brain);
    const steps = ctx.code!.walker.fromEndpoint("svc-api:POST:/orders").steps;
    const notify = steps.find((p) => p.symbol === "MailService.notify")!;
    expect(notify.touches).toEqual([{ verb: "calls", to: "ext-smtp-nodemailer", endpoint: null, call: "transporter.sendMail", line: 14 }]);
  });

  it("impact: if the provider changes, it reaches the feature even if the call lives in shared code", async () => {
    // The feature only has the endpoint's file: a utility outside its code sends the mail.
    const { brain } = await brainTs({ "product/feat-orders.md": page("feat-orders", "feat", ["code: [repo-shop:src/orders.ts]"]) });
    const r = impactOf(await loadContext(brain), { piece: "ext-smtp-nodemailer" }) as unknown as { features: Array<{ id: string }>; technical: Array<{ id: string }> };
    expect(r.features.map((f) => f.id)).toEqual(["feat-orders"]);
    expect(r.technical.map((t) => t.id)).toContain("svc-api:POST:/orders");
  });

  it("the unclassified dependency is a fidelity gap with a task for the agent", async () => {
    const { brain } = await brainTs();
    type F = { signals: Record<string, { ok: number; total: number }>; tasks: Array<{ signal: string; resolves: string; what: string }> };
    const a = fidelity(await loadContext(brain), { file: "src/notifier.ts" }) as unknown as F;
    expect(a.signals["effects"]).toEqual({ ok: 0, total: 1 });
    expect(a.tasks.find((t) => t.signal === "effects")).toMatchObject({ resolves: "agent", what: expect.stringContaining("acme-notify") });
    const mail = fidelity(await loadContext(brain), { file: "src/mail.ts" }) as unknown as F;
    expect(mail.signals["effects"]).toEqual({ ok: 1, total: 1 });
  });

  it("a hand-written ext- page that matches by package replaces the generated one", async () => {
    const { graph } = await brainTs({ "technology/ext-email.md": page("ext-email", "ext", ["aliases: [nodemailer]"]) });
    expect(graph.nodes.some((n) => n.id === "ext-smtp-nodemailer")).toBe(false);
    const mail = graph.nodes.find((n) => n.id === "ext-email")!;
    expect(mail.attributes["effect"]).toMatchObject({ category: "mail", dependency: "nodemailer" });
    expect(graph.edges.some((e) => e.from === "svc-api:POST:/orders" && e.to === "ext-email")).toBe(true);
  });

  it("an extractor classifies what the parser does not recognize and removes what is not an effect", async () => {
    const extractor = `console.log(JSON.stringify({
      effects: [{ file: "src/notifier.ts", line: 6, category: "messaging", service: "Acme Notify", dependency: "acme-notify", call: "client.dispatch", env: ["ACME_TOKEN"] }],
      remove: [{ type: "effect", file: "src/cache.ts", line: 4 }],
    }));`;
    const { r, graph } = await brainTs({}, extractor);
    expect(r.extractors[0]!.accepted).toMatchObject({ effects: 1, remove: 1 });
    const ids = graph.nodes.filter((n) => n.type === "ext").map((n) => n.id);
    expect(ids).toContain("ext-acme-notify");
    expect(ids).not.toContain("ext-redis-ioredis");
    expect(graph.nodes.find((n) => n.id === "ext-acme-notify")!.attributes["effect"]).toMatchObject({ category: "messaging", classified: true, env: ["ACME_TOKEN"] });
  });
});
