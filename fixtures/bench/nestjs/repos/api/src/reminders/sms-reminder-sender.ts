import { Injectable } from "@nestjs/common";
import type { ReminderSender } from "./reminder-sender";

@Injectable()
export class SmsReminderSender implements ReminderSender {
  async confirm(to: string, at: Date): Promise<void> {
    console.log(`sms to ${to}: confirmed ${at.toISOString()}`);
  }

  async remind(to: string, at: Date): Promise<void> {
    console.log(`sms to ${to}: reminder ${at.toISOString()}`);
  }
}
