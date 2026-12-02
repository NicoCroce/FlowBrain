import { Router, type Request, type Response } from "express";

export interface CreateOrder {
  productId: string;
  count: number;
}

export interface OrderCreated {
  id: string;
  status: string;
  total: number;
}

export interface Filter {
  page: number;
  order?: string;
}

export async function create(req: Request<{}, OrderCreated, CreateOrder>, res: Response<OrderCreated>) {
  res.json({ id: "1", status: "new", total: req.body.count });
}

export async function list(_req: Request<{}, OrderCreated[], null, Filter>, res: Response<OrderCreated[]>) {
  res.json([]);
}

export async function ver(_req: Request, res: Response<OrderCreated>) {
  res.json({ id: "1", status: "new", total: 0 });
}

export async function change(_req: Request, res: Response) {
  res.end();
}

export const router = Router();
router.post("/orders", create);
router.get("/orders", list);
router.get("/orders/:id", ver);
router.put("/orders/:id", change);
router.delete("/orders/:id", change);
