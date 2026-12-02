import { Router, type Request, type Response } from "express";
import { readProduct, readStock } from "../clients/catalog.js";

export async function getProduct(req: Request<{ id: string }>, res: Response) {
  const [product, stock] = await Promise.all([readProduct(req.params.id), readStock(req.params.id)]);
  res.json({ ...product, ...stock });
}

export const router = Router();
router.get("/products/:id", getProduct);
