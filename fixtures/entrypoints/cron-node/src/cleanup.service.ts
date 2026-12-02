import { Injectable } from "@nestjs/common";
import { Cron, CronExpression, Interval, Timeout } from "@nestjs/schedule";
import { OrdersRepo } from "./orders.repo";

@Injectable()
export class CleanupService {
  constructor(private readonly repo: OrdersRepo) {}

  @Cron("0 3 * * *", { name: "clean-orders" })
  clean() {
    return this.repo.deleteOld();
  }

  @Cron(CronExpression.EVERY_HOUR)
  summary() {
    return this.repo.summarize();
  }

  @Interval(60000)
  heartbeat() {
    return this.repo.count();
  }

  @Timeout("warm", 5000)
  warm() {
    return this.repo.count();
  }
}
