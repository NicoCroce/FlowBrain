import { Router, type Request, type Response } from "express";
import { leerProducto, leerStock } from "../clients/catalogo.js";

export async function getProducto(req: Request<{ id: string }>, res: Response) {
  const [producto, stock] = await Promise.all([leerProducto(req.params.id), leerStock(req.params.id)]);
  res.json({ ...producto, ...stock });
}

export const router = Router();
router.get("/productos/:id", getProducto);
