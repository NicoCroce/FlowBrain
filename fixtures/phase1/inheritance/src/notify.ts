import { PrismaClient } from "@prisma/client";

const prisma = new PrismaClient();

export interface Notifier {
  notify(): Promise<unknown>;
}
export class EmailNotifier implements Notifier {
  notify() {
    return prisma.mail.create({ data: {} });
  }
}
export class Notices {
  constructor(private readonly notifier: Notifier) {}
  send() {
    return this.notifier.notify();
  }
}
