import { NotifyClient } from "acme-notify";

const cliente = new NotifyClient();

export function notificar(mensaje: string) {
  return cliente.dispatch(mensaje);
}
