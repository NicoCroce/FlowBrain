import { Module } from "@nestjs/common";
import { APP_GUARD } from "@nestjs/core";
import { PedidosController } from "./pedidos.controller";
import { RolesGuard } from "./guards";

@Module({
  controllers: [PedidosController],
  providers: [{ provide: APP_GUARD, useClass: RolesGuard }],
})
export class AppModule {}
