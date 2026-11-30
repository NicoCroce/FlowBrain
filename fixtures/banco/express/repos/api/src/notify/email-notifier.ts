import type { Notifier } from "./notifier";

export class EmailNotifier implements Notifier {
  async notify(to: string, message: string): Promise<void> {
    console.log(`mail to ${to}: ${message}`);
  }
}
