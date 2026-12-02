import { Controller, Get, Module } from "@nestjs/common";

@Controller("users")
export class AdminController {
  @Get()
  list() {
    return [];
  }
}

@Controller()
export class ReportsController {
  @Get("daily")
  daily() {
    return [];
  }
}

@Module({ controllers: [AdminController] })
export class AdminModule {}

@Module({ controllers: [ReportsController] })
export class ReportsModule {}
