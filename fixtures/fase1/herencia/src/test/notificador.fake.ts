import type { Notificador } from "../notificar";

export class FakeNotificador implements Notificador {
  async avisar() {
    return null;
  }
}
