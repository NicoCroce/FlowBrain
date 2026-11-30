import { Controller, Get, Module } from "@nestjs/common";

@Controller("usuarios")
export class AdminController {
  @Get()
  listar() {
    return [];
  }
}

@Controller()
export class ReportesController {
  @Get("diario")
  diario() {
    return [];
  }
}

@Module({ controllers: [AdminController] })
export class AdminModule {}

@Module({ controllers: [ReportesController] })
export class ReportesModule {}
