import { sendSummary } from "./notices";
import { OrdersRepo } from "./orders.repo";

export interface Job {
  name: string;
}
export const defineJob = (name: string): Job => ({ name });
export const CONCILIAR = defineJob("conciliar");

export interface Registry {
  register(job: Job, h: { handle: () => unknown }): void;
}
export interface Scheduler {
  schedule(job: Job, payload: object, op: { schedulerId: string; everyMs: number }): Promise<void>;
}
interface Config {
  INTERVAL_RECONCILIATION_MS: number;
}
interface Agenda {
  define(name: string, f: () => unknown): void;
  every(when: string, name: string): void;
}
interface Queue {
  process(name: string, f: () => unknown): void;
  add(name: string, data: object, op: object): void;
}

/** Un programador propio sobre una cola: la clave del trabajo une el horario con quien lo atiende. */
export class Reconciliation {
  constructor(
    private readonly registry: Registry,
    private readonly scheduler: Scheduler,
    private readonly config: Config,
    private readonly repo: OrdersRepo,
  ) {}

  start() {
    this.registry.register(CONCILIAR, { handle: () => this.conciliar() });
    const { INTERVAL_RECONCILIATION_MS: everyMs } = this.config;
    return this.scheduler.schedule(CONCILIAR, {}, { schedulerId: "reconciliation", everyMs });
  }

  conciliar() {
    return this.repo.count();
  }
}

export function agenda(a: Agenda) {
  a.define("send-summary", sendSummary);
  a.every("5 minutes", "send-summary");
}

export function bull(queue: Queue, repo: OrdersRepo) {
  queue.process("purge", () => repo.deleteOld());
  queue.add("purge", {}, { repeat: { cron: "0 4 * * *" } });
}
