import { Injectable } from "@nestjs/common";
import type { ReminderSender } from "./reminder-sender";

@Injectable()
export class EmailReminderSender implements ReminderSender {
  async confirm(to: string, at: Date): Promise<void> {
    console.log(`mail to ${to}: appointment confirmed for ${this.format(at)}`);
  }

  async remind(to: string, at: Date): Promise<void> {
    console.log(`mail to ${to}: see you on ${this.format(at)}`);
  }

  private format(at: Date): string {
    return at.toISOString().slice(0, 16).replace("T", " ");
  }
}
