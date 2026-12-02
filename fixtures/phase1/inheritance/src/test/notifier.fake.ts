import type { Notifier } from "../notify";

export class FakeNotifier implements Notifier {
  async notify() {
    return null;
  }
}
