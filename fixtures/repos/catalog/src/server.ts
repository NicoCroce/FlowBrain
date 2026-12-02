import express, { type Request, type Response } from "express";

interface ProductInferred {
  id: string;
}

export function getProduct(req: Request<{ id: string }>, res: Response<ProductInferred>) {
  res.json({ id: req.params.id });
}

const app = express();
app.get("/products/:id", getProduct);
app.delete("/products/:id", (req: Request, res: Response) => res.status(204).end());
