import { prisma } from "../db.js";
import type { CasoDeUso } from "./ejecutor.js";

/** Cancela un pago pendiente con su motivo. */
export class CancelarPago implements CasoDeUso<{ id: string; motivo: string }, void> {
  async execute(entrada: { id: string; motivo: string }): Promise<void> {
    await prisma.pago.update({ where: { id: entrada.id }, data: { estado: "cancelado", motivo: entrada.motivo } });
  }
}
