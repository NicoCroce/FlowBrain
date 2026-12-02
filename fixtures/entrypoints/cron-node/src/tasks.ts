import cron from "node-cron";
import schedule from "node-schedule";
import { CronJob } from "cron";
import { PrismaClient } from "@prisma/client";
import { notify } from "./notices";
import { OrdersRepo } from "./orders.repo";

const repo = new OrdersRepo(new PrismaClient());

export function start() {
  cron.schedule("*/5 * * * *", () => repo.count());
  schedule.scheduleJob("report-daily", "0 8 * * *", notify);
  new CronJob("0 0 1 * *", () => {
    notify();
    repo.deleteOld();
  });
  // No es un horario: un `schedule` cualquiera no cuenta.
  schedule("tomorrow", () => repo.count());
}

function schedule(when: string, f: () => unknown) {
  return { when, f };
}
