import { Body, Controller, Get, Post } from "@nestjs/common";

interface CreateOrder {
  sku: string;
}
interface Order {
  id: string;
}

@Controller("orders")
export class OrdersController {
  @Get(":id")
  async one(): Promise<Order> {
    return { id: "1" };
  }

  @Post()
  create(@Body() dto: CreateOrder): Order {
    return { id: dto.sku };
  }
}
