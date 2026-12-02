import { Module } from "@nestjs/common";
import { RouterModule } from "@nestjs/core";
import { AdminModule, ReportsModule } from "./admin";
import { OrdersController, OrdersController, HealthController, NeutralController } from "./controllers";

@Module({
  imports: [AdminModule, ReportsModule, RouterModule.register([{ path: "admin", module: AdminModule, children: [{ path: "reports", module: ReportsModule }] }])],
  controllers: [OrdersController, OrdersController, HealthController, NeutralController],
})
export class AppModule {}
