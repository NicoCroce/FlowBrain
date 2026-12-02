import { prisma } from "./db.js";

/** Decorador de un manejador de comandos (como el de @nestjs/cqrs): registra la clase para un mensaje. */
export function CommandHandler(_message: unknown): ClassDecorator {
  return () => undefined;
}

export class ArchiveOrder {
  constructor(public readonly id: string) {}
}

@CommandHandler(ArchiveOrder)
export class ArchiveOrderHandler {
  async execute(c: ArchiveOrder): Promise<void> {
    await prisma.order.update({ where: { id: c.id }, data: { status: "archivado" } });
  }
}
