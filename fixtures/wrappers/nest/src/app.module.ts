import { Module } from "@nestjs/common";
import { APP_GUARD } from "@nestjs/core";
import { OrdersController } from "./orders.controller";
import { RolesGuard } from "./guards";

@Module({
  controllers: [OrdersController],
  providers: [{ provide: APP_GUARD, useClass: RolesGuard }],
})
export class AppModule {}
