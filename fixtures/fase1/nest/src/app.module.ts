import { Module } from "@nestjs/common";
import { RouterModule } from "@nestjs/core";
import { AdminModule, ReportesModule } from "./admin";
import { PedidosController, OrdenesController, HealthController, NeutroController } from "./controladores";

@Module({
  imports: [AdminModule, ReportesModule, RouterModule.register([{ path: "admin", module: AdminModule, children: [{ path: "reportes", module: ReportesModule }] }])],
  controllers: [PedidosController, OrdenesController, HealthController, NeutroController],
})
export class AppModule {}
