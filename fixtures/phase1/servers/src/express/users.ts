import { Router } from "express";
import { svc } from "../service";
import { ROUTES } from "./routes";

const asyncHandler = (fn: (req: unknown, res: unknown) => Promise<unknown>) => fn;

const router = Router();
router.get("/:id", (req, res) => res.json(svc.ver(Number(req.params.id))));
router
  .route("/:id/orders")
  .get(async (_req, res) => res.json(await svc.orders()))
  .post(async (_req, res) => res.json(await svc.createOrder()));
router.post(ROUTES.create, asyncHandler(async (_req, _res) => svc.create()));
export default router;
