import { prisma } from "../db.js";
import type { CasoDeUso } from "../ejecutor.js";

export class CerrarSesion implements CasoDeUso<{ id: string }, void> {
  async execute(entrada: { id: string }): Promise<void> {
    await prisma.sesion.delete({ where: { id: entrada.id } });
  }
}
