import { Router, type Request, type Response } from "express";
import { pagos } from "../servicios/pagos.js";
import { exigirSesion } from "../middleware/sesion.js";

export async function postReembolso(req: Request<{ id: string }, void, { motivo: string }>, res: Response) {
  await pagos.reembolsar(req.params.id, req.body.motivo);
  res.status(204).end();
}

export async function postCancelacion(req: Request<{ id: string }, void, { motivo: string }>, res: Response) {
  await pagos.cancelar(req.params.id, req.body.motivo);
  res.status(204).end();
}

export async function postOperacion(req: Request<{ id: string; accion: string }>, res: Response) {
  await pagos.operar(req.params.accion, req.params.id, {});
  res.status(204).end();
}

export const router = Router();
router.post("/payments/:id/refund", exigirSesion, postReembolso);
router.post("/payments/:id/cancel", exigirSesion, postCancelacion);
router.post("/payments/:id/:accion", postOperacion);
