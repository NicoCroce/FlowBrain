import express, { type Request, type Response } from "express";
import { stockDe } from "./repositorios/productos.js";

export async function getStock(req: Request<{ id: string }>, res: Response) {
  res.json(await stockDe(req.params.id));
}

export const stock = express.Router();
stock.get("/stock/:id", getStock);
