import { prisma } from "../db.js";
import type { UseCase } from "../executor.js";

export class CloseSession implements UseCase<{ id: string }, void> {
  async execute(entry: { id: string }): Promise<void> {
    await prisma.session.delete({ where: { id: entry.id } });
  }
}
