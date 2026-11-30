import { Router } from "express";
import { svc } from "../servicio";
import { RUTAS } from "./rutas";

const asyncHandler = (fn: (req: unknown, res: unknown) => Promise<unknown>) => fn;

const router = Router();
router.get("/:id", (req, res) => res.json(svc.ver(Number(req.params.id))));
router
  .route("/:id/orders")
  .get(async (_req, res) => res.json(await svc.ordenes()))
  .post(async (_req, res) => res.json(await svc.crearOrden()));
router.post(RUTAS.crear, asyncHandler(async (_req, _res) => svc.crear()));
export default router;
