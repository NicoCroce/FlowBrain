import { Inject, Module } from "@nestjs/common";
import { PrismaClient } from "@prisma/client";

const prisma = new PrismaClient();
export const PASARELA = "PASARELA";

export interface Pasarela {
  cobrar(): Promise<unknown>;
}
export class MpPasarela implements Pasarela {
  cobrar() {
    return prisma.payment.findMany();
  }
}
export class StripePasarela implements Pasarela {
  cobrar() {
    return prisma.payment.create({ data: {} });
  }
}

export class PagosService {
  constructor(private readonly pasarela: Pasarela) {}
  pagar() {
    return this.pasarela.cobrar();
  }
}

export class PagosConToken {
  constructor(@Inject(PASARELA) private readonly pasarela: Pasarela) {}
  pagar() {
    return this.pasarela.cobrar();
  }
}

@Module({ providers: [PagosService, PagosConToken, { provide: PASARELA, useFactory: () => new StripePasarela() }] })
export class PagosModule {}
