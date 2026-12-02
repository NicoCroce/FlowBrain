import { Router, type Request, type Response } from "express";

/**
 * La pasarela notifica el resultado del cobro.
 */

export async function postWebhookGateway(req: Request<{}, void, EventGateway>, res: Response) {
  void req.body;
  res.status(204).end();
}

export const router = Router();
router.post("/webhooks/gateway", postWebhookGateway);

export interface EventGateway {
  chargeId: string;
  status: 'approved' | 'rejected';
  type: string;
}
