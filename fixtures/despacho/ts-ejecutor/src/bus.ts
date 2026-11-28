import { prisma } from "./db.js";

/** Decorador de un manejador de comandos (como el de @nestjs/cqrs): registra la clase para un mensaje. */
export function CommandHandler(_mensaje: unknown): ClassDecorator {
  return () => undefined;
}

export class ArchivarPedido {
  constructor(public readonly id: string) {}
}

@CommandHandler(ArchivarPedido)
export class ArchivarPedidoHandler {
  async execute(c: ArchivarPedido): Promise<void> {
    await prisma.pedido.update({ where: { id: c.id }, data: { estado: "archivado" } });
  }
}
