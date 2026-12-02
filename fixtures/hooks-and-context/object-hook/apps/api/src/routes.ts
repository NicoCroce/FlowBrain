import { Router, type Request, type Response } from "express";

export async function list(_req: Request, res: Response) {
  res.json([]);
}

export async function create(_req: Request, res: Response) {
  res.json({});
}

export async function remove(_req: Request, res: Response) {
  res.end();
}

export async function otp(_req: Request, res: Response) {
  res.end();
}

export const router = Router();
router.get("/api/orders", list);
router.post("/api/orders", create);
router.delete("/api/orders/:id", remove);
router.post("/api/otp", otp);
