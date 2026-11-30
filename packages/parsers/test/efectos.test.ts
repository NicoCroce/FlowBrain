import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, describe, expect, it } from "vitest";
import { cargarContexto, compileDir, fidelidad, impactoDe, type Graph } from "@flowbrain/core";
import { efectosDelRepo, escribirIndex, esArchivoDeTest, indexar, leerRepo } from "../src/index.js";

/** Un repo sintético por lenguaje en `fixtures/efectos/<lenguaje>`: SDKs, librerías y APIs de terceros. */
const RAIZ = resolve(dirname(fileURLToPath(import.meta.url)), "../../..");
const FX = (l: string) => join(RAIZ, "fixtures/efectos", l);
const pagina = (id: string, tipo: string, extra: string[] = []) => ["---", `id: ${id}`, `tipo: ${tipo}`, `nombre: ${id}`, `resumen: ${id}.`, ...extra, "---", `# ${id}`].join("\n") + "\n";
const efectos = (l: string) => efectosDelRepo(leerRepo(FX(l)), { esTest: esArchivoDeTest }).map((e) => `${e.archivo}#L${e.linea} ${e.categoria} ${e.servicio} ${e.llamada}${e.env ? ` [${e.env.join(",")}]` : ""}${e.clasificado ? "" : " (sin clasificar)"}`);

const dirs: string[] = [];
afterAll(() => Promise.all(dirs.map((d) => rm(d, { recursive: true, force: true }))));

describe("efectos externos: detección por lenguaje", () => {
  it("TypeScript: cliente en un campo (nodemailer), exportado (S3, Redis), inyectado y librería sin clasificar", () => {
    expect(efectos("ts")).toEqual([
      "src/cache.ts#L4 cache Redis redis.set [REDIS_URL]",
      // La configuración sale del módulo de configuración que importa, filtrada por el proveedor (no LOG_LEVEL).
      "src/mail.ts#L14 mail SMTP transporter.sendMail [SMTP_HOST,SMTP_PASS,SMTP_USER]",
      "src/notificador.ts#L6 libreria acme-notify cliente.dispatch (sin clasificar)",
      "src/storage.ts#L6 almacenamiento AWS S3 s3.send [AWS_REGION,COMPROBANTES_BUCKET]",
    ]);
    // lodash, pino y axios no son efectos acá: utilidades, logging y HTTP (que lee el ts-parser).
  });

  it("Python: boto3 por servicio, smtplib en un with, Redis inyectado y requests solo hacia afuera", () => {
    expect(efectos("python")).toEqual([
      "app/cache.py#L14 cache Redis cliente.get",
      "app/cotizacion.py#L7 http_externo cotizaciones.bancoejemplo.com requests.get",
      // Sin host, la URL sale de la variable de un proveedor de SMS: mensajería. `http://usuarios:8000` es interno.
      "app/cotizacion.py#L16 mensajeria SMS_GATEWAY_URL requests.post [SMS_GATEWAY_URL]",
      "app/mail.py#L11 mail SMTP servidor.send_message [SMTP_HOST]",
      "app/storage.py#L9 almacenamiento AWS S3 s3.put_object [AWS_REGION,COMPROBANTES_BUCKET]",
    ]);
  });

  it("Go: net/smtp, go-redis en un campo del struct y net/http a un host externo", () => {
    expect(efectos("go")).toEqual([
      "internal/avisos.go#L11 mail SMTP smtp.SendMail",
      "internal/avisos.go#L15 http_externo cotizaciones.bancoejemplo.com http.Get",
      "internal/cache.go#L22 cache Redis rdb.Set [REDIS_ADDR]",
    ]);
  });

  it("Java: clientes inyectados por constructor (JavaMailSender, S3Client) y RestTemplate", () => {
    expect(efectos("java")).toEqual([
      "src/main/java/com/tienda/AvisosService.java#L26 mail SMTP mailSender.send",
      "src/main/java/com/tienda/AvisosService.java#L30 almacenamiento AWS S3 s3.putObject",
      "src/main/java/com/tienda/AvisosService.java#L34 http_externo cotizaciones.bancoejemplo.com http.getForObject",
    ]);
  });

  it("PHP: Stripe en una propiedad y la fachada Mail de Laravel (Log no es un efecto)", () => {
    expect(efectos("php")).toEqual(["src/Cobros.php#L21 pagos Stripe stripe.charges.create [STRIPE_SECRET]", "src/Cobros.php#L22 mail SMTP Mail.to().send"]);
  });
});

/** Indexa el fixture TS contra un brain con `svc-api` (y páginas extra) y compila. */
async function brainTs(extra: Record<string, string> = {}, extractor?: string) {
  const brain = await mkdtemp(join(tmpdir(), "brain-efectos-"));
  dirs.push(brain);
  await mkdir(join(brain, "technology"), { recursive: true });
  await mkdir(join(brain, "product"), { recursive: true });
  await writeFile(join(brain, "technology", "repo-tienda.md"), pagina("repo-tienda", "repo"));
  await writeFile(join(brain, "technology", "svc-api.md"), pagina("svc-api", "svc", ["vive_en: [repo-tienda]", "puntos_de_entrada:", "  arranque: src/app.ts"]));
  await writeFile(join(brain, "product", "feat-pedidos.md"), pagina("feat-pedidos", "feat", ["codigo: [repo-tienda:src]"]));
  for (const [ruta, txt] of Object.entries(extra)) await writeFile(join(brain, ruta), txt);
  if (extractor) {
    await mkdir(join(brain, "extractors", "repo-tienda"), { recursive: true });
    await writeFile(join(brain, "extractors", "repo-tienda", "efectos.mjs"), extractor);
  }
  const r = await indexar(FX("ts"), brain, { repo: "repo-tienda", extractores: { aprobar: true } });
  await escribirIndex(brain, r);
  await compileDir(brain);
  const graph = JSON.parse(await readFile(join(brain, "_build/graph.json"), "utf8")) as Graph;
  return { brain, r, graph };
}

describe("efectos externos: del índice al grafo", () => {
  it("cada efecto va a un nodo ext generado, con categoría, configuración y la relación del endpoint", async () => {
    const { r, graph } = await brainTs();
    const ext = graph.nodes.filter((n) => n.tipo === "ext");
    expect(ext.map((n) => `${n.id} · ${n.nombre} · ${n.origen}`)).toEqual([
      "ext-acme-notify · acme-notify · parser",
      "ext-aws-s3 · AWS S3 · @aws-sdk/client-s3 · parser",
      // HTTP: un host de internet que no es de ningún nodo; y una URL que sale entera de la variable de un proveedor.
      "ext-bancoejemplo · cotizaciones.bancoejemplo.com · parser",
      "ext-redis-ioredis · Redis · ioredis · parser",
      "ext-sms-gateway-url · SMS_GATEWAY_URL · HTTP · parser",
      "ext-smtp-nodemailer · SMTP · nodemailer · parser",
    ]);
    const smtp = ext.find((n) => n.id === "ext-smtp-nodemailer")!.atributos["efecto"] as Record<string, unknown>;
    expect(smtp).toMatchObject({ categoria: "mail", dependencia: "nodemailer", env: ["SMTP_HOST", "SMTP_PASS", "SMTP_USER"], clasificado: true, usos: [{ evidencia: "repo-tienda:src/mail.ts#L14", llamada: "transporter.sendMail" }] });
    // Ninguna llamada HTTP a afuera queda pendiente: va a su externo.
    expect(r.pendientes.filter((p) => p.verbo === "llama_a")).toEqual([]);
    // Un nodo generado no tiene página: los borradores no lo proponen como relación.
    expect(r.aristas.some((a) => a.hasta.startsWith("ext-"))).toBe(false);
    const rel = (d: string) => graph.edges.filter((e) => e.desde === d && e.hasta.startsWith("ext-")).map((e) => `${e.verbo} ${e.hasta} ${e.evidencia}`);
    expect(rel("svc-api")).toContain("llama_a ext-smtp-nodemailer repo-tienda:src/mail.ts#L14");
    expect(rel("svc-api:POST:/pedidos")).toEqual([
      "llama_a ext-acme-notify repo-tienda:src/notificador.ts#L6",
      "llama_a ext-aws-s3 repo-tienda:src/storage.ts#L6",
      "llama_a ext-bancoejemplo repo-tienda:src/cotizacion.ts#L4",
      "llama_a ext-redis-ioredis repo-tienda:src/cache.ts#L4",
      "llama_a ext-sms-gateway-url repo-tienda:src/cotizacion.ts#L9",
      "llama_a ext-smtp-nodemailer repo-tienda:src/mail.ts#L14",
    ]);
    expect(rel("svc-api:GET:/pedidos")).toEqual([]);
    // La funcionalidad también: `impacto` sobre el proveedor llega a ella.
    expect(rel("feat-pedidos")).toContain("llama_a ext-smtp-nodemailer repo-tienda:src/mail.ts#L14");
  });

  it("el paso que llama al externo lo tiene en «toca», con la llamada y su línea", async () => {
    const { brain } = await brainTs();
    const ctx = await cargarContexto(brain);
    const pasos = ctx.codigo!.recorredor.desdeEndpoint("svc-api:POST:/pedidos").pasos;
    const avisar = pasos.find((p) => p.simbolo === "MailService.avisar")!;
    expect(avisar.toca).toEqual([{ verbo: "llama_a", hasta: "ext-smtp-nodemailer", endpoint: null, llamada: "transporter.sendMail", linea: 14 }]);
  });

  it("impacto: si cambia el proveedor, llega a la funcionalidad aunque la llamada viva en código compartido", async () => {
    // La funcionalidad solo tiene el archivo del endpoint: el mail lo manda una utilidad fuera de su código.
    const { brain } = await brainTs({ "product/feat-pedidos.md": pagina("feat-pedidos", "feat", ["codigo: [repo-tienda:src/pedidos.ts]"]) });
    const r = impactoDe(await cargarContexto(brain), { pieza: "ext-smtp-nodemailer" }) as unknown as { funcionalidades: Array<{ id: string }>; tecnicas: Array<{ id: string }> };
    expect(r.funcionalidades.map((f) => f.id)).toEqual(["feat-pedidos"]);
    expect(r.tecnicas.map((t) => t.id)).toContain("svc-api:POST:/pedidos");
  });

  it("la dependencia sin clasificar es un hueco de fidelidad con tarea para el agente", async () => {
    const { brain } = await brainTs();
    type F = { signals: Record<string, { ok: number; total: number }>; tareas: Array<{ signal: string; resuelve: string; que: string }> };
    const a = fidelidad(await cargarContexto(brain), { archivo: "src/notificador.ts" }) as unknown as F;
    expect(a.signals["efectos"]).toEqual({ ok: 0, total: 1 });
    expect(a.tareas.find((t) => t.signal === "efectos")).toMatchObject({ resuelve: "agente", que: expect.stringContaining("acme-notify") });
    const mail = fidelidad(await cargarContexto(brain), { archivo: "src/mail.ts" }) as unknown as F;
    expect(mail.signals["efectos"]).toEqual({ ok: 1, total: 1 });
  });

  it("una página ext- escrita a mano que coincide por paquete reemplaza al generado", async () => {
    const { graph } = await brainTs({ "technology/ext-correo.md": pagina("ext-correo", "ext", ["aliases: [nodemailer]"]) });
    expect(graph.nodes.some((n) => n.id === "ext-smtp-nodemailer")).toBe(false);
    const correo = graph.nodes.find((n) => n.id === "ext-correo")!;
    expect(correo.atributos["efecto"]).toMatchObject({ categoria: "mail", dependencia: "nodemailer" });
    expect(graph.edges.some((e) => e.desde === "svc-api:POST:/pedidos" && e.hasta === "ext-correo")).toBe(true);
  });

  it("un extractor clasifica lo que el parser no reconoce y quita lo que no es un efecto", async () => {
    const extractor = `console.log(JSON.stringify({
      efectos: [{ archivo: "src/notificador.ts", linea: 6, categoria: "mensajeria", servicio: "Acme Notify", dependencia: "acme-notify", llamada: "cliente.dispatch", env: ["ACME_TOKEN"] }],
      quitar: [{ tipo: "efecto", archivo: "src/cache.ts", linea: 4 }],
    }));`;
    const { r, graph } = await brainTs({}, extractor);
    expect(r.extractores[0]!.aceptados).toMatchObject({ efectos: 1, quitar: 1 });
    const ids = graph.nodes.filter((n) => n.tipo === "ext").map((n) => n.id);
    expect(ids).toContain("ext-acme-notify");
    expect(ids).not.toContain("ext-redis-ioredis");
    expect(graph.nodes.find((n) => n.id === "ext-acme-notify")!.atributos["efecto"]).toMatchObject({ categoria: "mensajeria", clasificado: true, env: ["ACME_TOKEN"] });
  });
});
