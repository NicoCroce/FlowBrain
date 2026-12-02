import { Router, type Request, type Response } from "express";
import { service } from "./services.js";

export async function createOrder(req: Request, res: Response) {
  await service.create(req.body.id);
  res.status(201).end();
}

export async function closeSession(req: Request, res: Response) {
  await service.close(req.params.id);
  res.status(204).end();
}

export async function audit(req: Request, res: Response) {
  await service.audit(req.body.event);
  res.status(204).end();
}

export async function archiveOrder(req: Request, res: Response) {
  await service.archive(req.params.id);
  res.status(204).end();
}

export async function byType(req: Request, res: Response) {
  await service.byType(req.params.type, {});
  res.status(204).end();
}

export const router = Router();
router.post("/orders", createOrder);
router.delete("/sessions/:id", closeSession);
router.post("/audit", audit);
router.post("/orders/:id/archive", archiveOrder);
router.post("/cases/:type", byType);
