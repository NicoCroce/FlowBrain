import { prisma } from "../db.js";
import type { CasoDeUso } from "../ejecutor.js";

export class Auditar implements CasoDeUso<{ evento: string }, void> {
  async execute(entrada: { evento: string }): Promise<void> {
    await prisma.auditoria.create({ data: { id: "a", evento: entrada.evento } });
  }
}
