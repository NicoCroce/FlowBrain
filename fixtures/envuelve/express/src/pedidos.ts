import { Router } from "express";
import { requireAuth } from "./auth";

export const pedidosRouter = Router();

pedidosRouter.get("/api/pedidos/publicos", (_req, res) => res.json([]));

pedidosRouter.use(requireAuth);

pedidosRouter.get("/api/pedidos", (_req, res) => res.json([]));

// limitarPedidos: lo registra el gateway por configuración, no este archivo (lo declara un extractor).
