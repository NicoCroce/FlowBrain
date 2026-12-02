import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { beforeAll, describe, expect, it } from "vitest";
import { readRepo, phpParser, type Extraction } from "../src/index.js";

/**
 * PHP entries that are not HTTP (dec. 277): console commands (`COMMAND`), message and job handlers (`QUEUE`), event
 * listeners (`EVENT`) and Laravel's cron (`CRON`). The evidence is the method that serves each one. Own fixture in
 * `fixtures/php-entrypoints`.
 */
const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "../../..");
const FX = join(ROOT, "fixtures/php-entrypoints");
const entries = (x: Extraction, method: string) =>
  x.endpoints
    .filter((e) => e.method === method)
    .map((e) => `${e.method} ${e.path} ${e.file}#L${e.line}${e.schedule ? ` [${e.schedule}]` : ""}`)
    .sort();

describe("php-parser: non-HTTP entries (fixtures/php-entrypoints)", () => {
  let x: Extraction;
  beforeAll(async () => {
    x = await phpParser.extract(readRepo(FX));
  });

  it("console commands: Symfony (#[AsCommand], $defaultName) by execute and Laravel ($signature) by handle", () => {
    expect(entries(x, "COMMAND")).toEqual([
      "COMMAND /app-purge-drafts src/Command/PurgeDrafts.php#L11",
      "COMMAND /app-sync-accounts src/Command/SyncAccounts.php#L12",
      "COMMAND /catalog-rebuild app/Console/Commands/RebuildIndex.php#L12",
    ]);
  });

  it("a class called ...Command that does not extend Command is not a command", () => {
    expect(x.endpoints.filter((e) => e.file === "src/Command/ReportCommand.php")).toEqual([]);
  });

  it("queues: Symfony Messenger by message class and Laravel jobs (ShouldQueue) with their queue", () => {
    expect(entries(x, "QUEUE")).toEqual([
      // MessageHandlerInterface, #[AsMessageHandler] on the class and on methods (with `handles:`).
      "QUEUE /ArchiveOrder src/MessageHandler/ArchiveOrderHandler.php#L9",
      "QUEUE /PingWidget src/MessageHandler/WidgetHandlers.php#L10",
      "QUEUE /RefreshPrices src/MessageHandler/RefreshPricesHandler.php#L12",
      "QUEUE /ResetWidget src/MessageHandler/WidgetHandlers.php#L15",
      // Without a declared queue, with `public $queue` and with `$this->onQueue()` in the constructor.
      "QUEUE /TouchCache app/Jobs/TouchCache.php#L9",
      "QUEUE /mail/SendDigest app/Jobs/SendDigest.php#L12",
      "QUEUE /media/ResizeImage app/Jobs/ResizeImage.php#L14",
    ]);
    // A `handle` without ShouldQueue is not queued; a queued listener is an EVENT, not a QUEUE.
    expect(x.endpoints.filter((e) => /InlineTask|NotifyTeam/.test(e.file) && e.method === "QUEUE")).toEqual([]);
  });

  it("events: Laravel listeners (Listeners/ and $listen) and Symfony's #[AsEventListener]", () => {
    expect(entries(x, "EVENT")).toEqual([
      "EVENT /MemberJoined app/Listeners/NotifyTeam.php#L10",
      "EVENT /OrderPlaced app/Handlers/UpdateStock.php#L7",
      "EVENT /kernel.request src/EventListener/LocaleListener.php#L10",
    ]);
  });

  it("Laravel cron: by the repo's command, or on the schedule line if it is not there", () => {
    expect(entries(x, "CRON")).toEqual([
      "CRON /catalog-rebuild app/Console/Commands/RebuildIndex.php#L12 [daily]",
      "CRON /vendor-cleanup app/Console/Kernel.php#L13 [hourly]",
    ]);
  });

  it("ninguna entrada trae contrato HTTP", () => {
    expect(x.endpoints.every((e) => e.request === null && e.response === null)).toBe(true);
  });
});
