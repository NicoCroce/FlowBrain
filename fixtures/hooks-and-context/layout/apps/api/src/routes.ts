import { Router, type Request, type Response } from "express";

export async function session(_req: Request, res: Response) {
  res.json({ name: "x" });
}

export async function permissions(_req: Request, res: Response) {
  res.json([]);
}

export async function users(_req: Request, res: Response) {
  res.json([]);
}

export async function lists(_req: Request, res: Response) {
  res.json([]);
}

export const router = Router();
router.get("/api/session", session);
router.get("/api/permissions", permissions);
router.get("/api/users", users);
router.get("/api/lists", lists);
