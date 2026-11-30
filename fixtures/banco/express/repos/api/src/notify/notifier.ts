export interface Notifier {
  notify(to: string, message: string): Promise<void>;
}
