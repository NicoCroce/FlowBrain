import { prisma } from "../db.js";
import type { UseCase } from "../executor.js";

export class CreateOrder implements UseCase<{ id: string }, void> {
  async execute(entry: { id: string }): Promise<void> {
    await prisma.order.create({ data: { id: entry.id, status: "new" } });
  }
}
