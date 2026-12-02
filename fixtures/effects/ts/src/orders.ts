import _ from "lodash";
import pino from "pino";
import { MailService } from "./mail";
import { uploadReceipt } from "./storage";
import { remind } from "./cache";
import { notify } from "./notifier";
import { notifyPorSms, quote } from "./quote";

const log = pino();
const mail = new MailService();

export async function createOrder(req: any, res: any) {
  log.info("order new");
  const total = _.sum(req.body.items.map((i: any) => i.price));
  await mail.notify(req.body.email, `Total: ${total}`);
  await uploadReceipt(req.body.id, JSON.stringify(req.body));
  await remind(req.body.id, "created");
  await notify("order created");
  await notifyPorSms(req.body.phone);
  res.json({ total, change: await quote() });
}

export function listOrders(req: any, res: any) {
  res.json([]);
}
