import { Router, type Request, type Response } from "express";

export interface CreateOrder {
  productId: string;
  count: number;
  address: string;
  note?: string;
}

export interface OrderCreated {
  id: string;
  status: string;
  total: number;
}

export interface Listing {
  items: unknown[];
  total: number;
  page: number;
}

export interface OrderDetail {
  id: string;
  status: string;
  total: number;
  estimated_delivery: string;
}

export async function create(req: Request<{}, OrderCreated, CreateOrder>, res: Response<OrderCreated>) {
  res.json({ id: "1", status: "new", total: req.body.count });
}

export async function list(_req: Request, res: Response<Listing>) {
  res.json({ items: [], total: 0, page: 1 });
}

export async function upload(_req: Request<{ id: string }, null, unknown>, res: Response) {
  res.end();
}

export async function ver(_req: Request, res: Response<OrderDetail>) {
  res.json({ id: "1", status: "new", total: 0, estimated_delivery: "tomorrow" });
}

export const router = Router();
router.post("/orders", create);
router.get("/orders", list);
router.post("/orders/:id/photo", upload);
router.get("/orders/:id", ver);

export interface Confirmacion {
  reason: string;
}

export async function confirm(_req: Request<{ id: string }, null, Confirmacion>, res: Response) {
  res.end();
}

router.post("/orders/:id/confirm", confirm);
