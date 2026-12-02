import { Router } from "express";
import { requireAuth } from "./auth";

export const ordersRouter = Router();

ordersRouter.get("/orders/public", (_req, res) => res.json([]));

ordersRouter.use(requireAuth);

ordersRouter.get("/orders", (_req, res) => res.json([]));

// limitarOrders: lo registra el gateway por configuración, no este archivo (lo declara un extractor).
