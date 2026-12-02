import { Router, type Request, type Response } from "express";
import { payments } from "../services/payments.js";
import { requireSession } from "../middleware/session.js";

export async function postRefund(req: Request<{ id: string }, void, { reason: string }>, res: Response) {
  await payments.refund(req.params.id, req.body.reason);
  res.status(204).end();
}

export async function postCancellation(req: Request<{ id: string }, void, { reason: string }>, res: Response) {
  await payments.cancel(req.params.id, req.body.reason);
  res.status(204).end();
}

export async function postOperation(req: Request<{ id: string; action: string }>, res: Response) {
  await payments.operate(req.params.action, req.params.id, {});
  res.status(204).end();
}

export const router = Router();
router.post("/payments/:id/refund", requireSession, postRefund);
router.post("/payments/:id/cancel", requireSession, postCancellation);
router.post("/payments/:id/:action", postOperation);
