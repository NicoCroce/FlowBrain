import { prisma } from "../db.js";
import type { CasoDeUso } from "../ejecutor.js";

export class CrearPedido implements CasoDeUso<{ id: string }, void> {
  async execute(entrada: { id: string }): Promise<void> {
    await prisma.pedido.create({ data: { id: entrada.id, estado: "nuevo" } });
  }
}
