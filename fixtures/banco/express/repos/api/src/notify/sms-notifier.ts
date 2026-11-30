import type { Notifier } from "./notifier";

export class SmsNotifier implements Notifier {
  async notify(to: string, message: string): Promise<void> {
    console.log(`sms to ${to}: ${message}`);
  }
}
