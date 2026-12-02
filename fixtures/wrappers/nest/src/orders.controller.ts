import { Body, Controller, Get, Post, UseFilters, UseGuards, UseInterceptors, UsePipes, ValidationPipe } from "@nestjs/common";
import { HttpErrorFilter, JwtAuthGuard, LoggingInterceptor, RolesGuard } from "./guards";

@Controller("orders")
@UseGuards(JwtAuthGuard)
@UseInterceptors(LoggingInterceptor)
export class OrdersController {
  @Get()
  list() {
    return [];
  }

  @Post()
  @UseGuards(RolesGuard)
  @UsePipes(new ValidationPipe())
  @UseFilters(HttpErrorFilter)
  create(@Body() body: { total: number }) {
    return body;
  }
}
