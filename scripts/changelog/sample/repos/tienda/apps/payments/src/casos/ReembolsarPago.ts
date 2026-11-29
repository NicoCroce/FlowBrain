import { prisma } from "../db.js";
import type { CasoDeUso } from "./ejecutor.js";

/** Devuelve el pago: lo marca reembolsado y registra el reembolso. */
export class ReembolsarPago implements CasoDeUso<{ id: string; motivo: string }, void> {
  async execute(entrada: { id: string; motivo: string }): Promise<void> {
    const pago = await prisma.pago.findUnique({ where: { id: entrada.id }, select: { monto: true, estado: true } });
    if (!pago || pago.estado !== "aprobado") throw new Error("solo se reembolsa un pago aprobado");
    await prisma.pago.update({ where: { id: entrada.id }, data: { estado: "reembolsado", reembolsadoEn: new Date() } });
    await prisma.reembolso.create({ data: { id: entrada.id, pagoId: entrada.id, monto: pago.monto, motivo: entrada.motivo } });
  }
}
