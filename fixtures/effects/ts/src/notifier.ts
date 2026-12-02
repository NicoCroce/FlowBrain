import { NotifyClient } from "acme-notify";

const client = new NotifyClient();

export function notify(message: string) {
  return client.dispatch(message);
}
