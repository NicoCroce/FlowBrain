import { prisma } from "../db.js";
import type { UseCase } from "../executor.js";

export class Audit implements UseCase<{ event: string }, void> {
  async execute(entry: { event: string }): Promise<void> {
    await prisma.audit.create({ data: { id: "a", event: entry.event } });
  }
}
