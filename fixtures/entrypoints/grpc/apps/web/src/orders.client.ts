import type { ClientGrpc } from "@nestjs/microservices";
import * as grpc from "@grpc/grpc-js";

interface OrdersGrpc {
  create(p: { productId: string }): unknown;
  list(f: { page: number }): unknown;
  cancel(p: { id: string }): unknown;
}

/** Cliente de NestJS: `getService` por el nombre del servicio del `.proto`. */
export class OrdersClient {
  private orders!: OrdersGrpc;

  constructor(private readonly client: ClientGrpc) {}

  onModuleInit() {
    this.orders = this.client.getService<OrdersGrpc>("Orders");
  }

  create(productId: string) {
    return this.orders.create({ productId });
  }

  list() {
    return this.orders.list({ page: 1 });
  }

  cancel(id: string) {
    return this.orders.cancel({ id });
  }
}

declare const pkg: any;
/** Cliente de grpc-js: el constructor del servicio, con la dirección. */
const stock = new pkg.orders.v1.Stock("stock:50051", grpc.credentials.createInsecure());

export function book(id: string) {
  stock.book({ id }, () => undefined);
}
