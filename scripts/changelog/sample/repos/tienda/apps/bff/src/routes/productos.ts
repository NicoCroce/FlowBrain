import { Router, type Request, type Response } from "express";
import { leerProducto } from "../clients/catalogo.js";

export async function getProducto(req: Request<{ id: string }>, res: Response) {
  res.json(await leerProducto(req.params.id));
}

export const router = Router();
router.get("/productos/:id", getProducto);
