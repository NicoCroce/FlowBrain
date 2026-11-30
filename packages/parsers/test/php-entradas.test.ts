import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { beforeAll, describe, expect, it } from "vitest";
import { leerRepo, phpParser, type Extraccion } from "../src/index.js";

/**
 * Entradas de PHP que no son HTTP (dec. 277): comandos de consola (`COMANDO`), handlers de mensajes y jobs (`COLA`),
 * listeners de eventos (`EVENTO`) y el cron de Laravel (`CRON`). La evidencia es el método que atiende cada una.
 * Fixture propio en `fixtures/php-entradas`.
 */
const RAIZ = resolve(dirname(fileURLToPath(import.meta.url)), "../../..");
const FX = join(RAIZ, "fixtures/php-entradas");
const entradas = (x: Extraccion, metodo: string) =>
  x.endpoints
    .filter((e) => e.metodo === metodo)
    .map((e) => `${e.metodo} ${e.ruta} ${e.archivo}#L${e.linea}${e.horario ? ` [${e.horario}]` : ""}`)
    .sort();

describe("php-parser: entradas que no son HTTP (fixtures/php-entradas)", () => {
  let x: Extraccion;
  beforeAll(async () => {
    x = await phpParser.extract(leerRepo(FX));
  });

  it("comandos de consola: Symfony (#[AsCommand], $defaultName) por execute y Laravel ($signature) por handle", () => {
    expect(entradas(x, "COMANDO")).toEqual([
      "COMANDO /app-purge-drafts src/Command/PurgeDrafts.php#L11",
      "COMANDO /app-sync-accounts src/Command/SyncAccounts.php#L12",
      "COMANDO /catalog-rebuild app/Console/Commands/RebuildIndex.php#L12",
    ]);
  });

  it("una clase que se llama ...Command y no extiende Command no es un comando", () => {
    expect(x.endpoints.filter((e) => e.archivo === "src/Command/ReportCommand.php")).toEqual([]);
  });

  it("colas: Symfony Messenger por la clase del mensaje y jobs de Laravel (ShouldQueue) con su cola", () => {
    expect(entradas(x, "COLA")).toEqual([
      // MessageHandlerInterface, #[AsMessageHandler] en la clase y en métodos (con `handles:`).
      "COLA /ArchiveOrder src/MessageHandler/ArchiveOrderHandler.php#L9",
      "COLA /PingWidget src/MessageHandler/WidgetHandlers.php#L10",
      "COLA /RefreshPrices src/MessageHandler/RefreshPricesHandler.php#L12",
      "COLA /ResetWidget src/MessageHandler/WidgetHandlers.php#L15",
      // Sin cola declarada, con `public $queue` y con `$this->onQueue()` en el constructor.
      "COLA /TouchCache app/Jobs/TouchCache.php#L9",
      "COLA /mail/SendDigest app/Jobs/SendDigest.php#L12",
      "COLA /media/ResizeImage app/Jobs/ResizeImage.php#L14",
    ]);
    // Un `handle` sin ShouldQueue no se encola; un listener encolado es un EVENTO, no una COLA.
    expect(x.endpoints.filter((e) => /InlineTask|NotifyTeam/.test(e.archivo) && e.metodo === "COLA")).toEqual([]);
  });

  it("eventos: listeners de Laravel (Listeners/ y $listen) y #[AsEventListener] de Symfony", () => {
    expect(entradas(x, "EVENTO")).toEqual([
      "EVENTO /MemberJoined app/Listeners/NotifyTeam.php#L10",
      "EVENTO /OrderPlaced app/Handlers/UpdateStock.php#L7",
      "EVENTO /kernel.request src/EventListener/LocaleListener.php#L10",
    ]);
  });

  it("cron de Laravel: por el comando del repo, o en la línea del schedule si no está", () => {
    expect(entradas(x, "CRON")).toEqual([
      "CRON /catalog-rebuild app/Console/Commands/RebuildIndex.php#L12 [daily]",
      "CRON /vendor-cleanup app/Console/Kernel.php#L13 [hourly]",
    ]);
  });

  it("ninguna entrada trae contrato HTTP", () => {
    expect(x.endpoints.every((e) => e.request === null && e.response === null)).toBe(true);
  });
});
