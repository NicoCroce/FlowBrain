export const REMINDER_SENDER = Symbol("REMINDER_SENDER");

export interface ReminderSender {
  confirm(to: string, at: Date): Promise<void>;
  remind(to: string, at: Date): Promise<void>;
}
