import { Body, Controller, Get, Post, UseFilters, UseGuards, UseInterceptors, UsePipes, ValidationPipe } from "@nestjs/common";
import { HttpErrorFilter, JwtAuthGuard, LoggingInterceptor, RolesGuard } from "./guards";

@Controller("pedidos")
@UseGuards(JwtAuthGuard)
@UseInterceptors(LoggingInterceptor)
export class PedidosController {
  @Get()
  listar() {
    return [];
  }

  @Post()
  @UseGuards(RolesGuard)
  @UsePipes(new ValidationPipe())
  @UseFilters(HttpErrorFilter)
  crear(@Body() body: { total: number }) {
    return body;
  }
}
