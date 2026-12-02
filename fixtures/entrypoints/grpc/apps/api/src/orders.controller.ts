import { Controller } from "@nestjs/common";
import { GrpcMethod } from "@nestjs/microservices";
import { PrismaClient } from "@prisma/client";

@Controller()
export class OrdersController {
  constructor(private readonly db: PrismaClient) {}

  @GrpcMethod("Orders", "Create")
  create(data: { productId: string }) {
    return this.db.order.create({ data: { id: data.productId } });
  }

  @GrpcMethod("Orders")
  list() {
    return this.db.order.findMany();
  }
}
