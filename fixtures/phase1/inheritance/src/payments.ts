import { Inject, Module } from "@nestjs/common";
import { PrismaClient } from "@prisma/client";

const prisma = new PrismaClient();
export const GATEWAY = "GATEWAY";

export interface Gateway {
  charge(): Promise<unknown>;
}
export class MpGateway implements Gateway {
  charge() {
    return prisma.payment.findMany();
  }
}
export class StripeGateway implements Gateway {
  charge() {
    return prisma.payment.create({ data: {} });
  }
}

export class PaymentsService {
  constructor(private readonly gateway: Gateway) {}
  pay() {
    return this.gateway.charge();
  }
}

export class PaymentsConToken {
  constructor(@Inject(GATEWAY) private readonly gateway: Gateway) {}
  pay() {
    return this.gateway.charge();
  }
}

@Module({ providers: [PaymentsService, PaymentsConToken, { provide: GATEWAY, useFactory: () => new StripeGateway() }] })
export class PaymentsModule {}
