import { PrismaClient } from "@prisma/client";

const prisma = new PrismaClient();

export interface Notificador {
  avisar(): Promise<unknown>;
}
export class EmailNotificador implements Notificador {
  avisar() {
    return prisma.mail.create({ data: {} });
  }
}
export class Avisos {
  constructor(private readonly notificador: Notificador) {}
  enviar() {
    return this.notificador.avisar();
  }
}
