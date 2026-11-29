import _ from "lodash";
import pino from "pino";
import { MailService } from "./mail";
import { subirComprobante } from "./storage";
import { recordar } from "./cache";
import { notificar } from "./notificador";
import { avisarPorSms, cotizar } from "./cotizacion";

const log = pino();
const mail = new MailService();

export async function crearPedido(req: any, res: any) {
  log.info("pedido nuevo");
  const total = _.sum(req.body.items.map((i: any) => i.precio));
  await mail.avisar(req.body.email, `Total: ${total}`);
  await subirComprobante(req.body.id, JSON.stringify(req.body));
  await recordar(req.body.id, "creado");
  await notificar("pedido creado");
  await avisarPorSms(req.body.telefono);
  res.json({ total, cambio: await cotizar() });
}

export function listarPedidos(req: any, res: any) {
  res.json([]);
}
