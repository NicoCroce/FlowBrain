import { Router, type Request, type Response } from "express";
import { AuthService } from "./auth/auth.service";

const service = new AuthService();

export async function restore(req: Request, res: Response) {
  await service.restorePassword(req.body.mail);
  res.json({ ok: true });
}

export function logout(_req: Request, res: Response) {
  res.clearCookie("auth_token");
  res.json({ message: "bye" });
}

export const router = Router();
router.post("/auth/restore", restore);
router.post("/auth/logout", logout);
