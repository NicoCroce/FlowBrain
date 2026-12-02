import express, { type Request, type Response } from "express";
import { stockOf } from "./repositories/products.js";

export async function getStock(req: Request<{ id: string }>, res: Response) {
  res.json(await stockOf(req.params.id));
}

export const stock = express.Router();
stock.get("/stock/:id", getStock);
