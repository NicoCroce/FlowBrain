import { Router, type Request, type Response } from "express";

export async function login(_req: Request, res: Response) {
  res.json({});
}

export async function logout(_req: Request, res: Response) {
  res.end();
}

export async function add(_req: Request, res: Response) {
  res.end();
}

export async function clear(_req: Request, res: Response) {
  res.end();
}

export async function permissions(_req: Request, res: Response) {
  res.json([]);
}

export async function token(_req: Request, res: Response) {
  res.end();
}

export const router = Router();
router.post("/api/login", login);
router.post("/api/logout", logout);
router.post("/api/cart/:id", add);
router.delete("/api/cart", clear);
router.get("/api/permissions", permissions);
router.put("/api/token", token);
