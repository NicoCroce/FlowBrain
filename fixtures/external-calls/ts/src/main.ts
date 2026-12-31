import { Router, type Request, type Response } from "express";
import { count } from "some-metrics";
import { execute } from "./execute";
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

const settings = { version: process.env.APP_VERSION, max: 25 };

export function version(_req: Request, res: Response) {
  res.json({ version: settings.version });
}

export function metric(_req: Request, res: Response) {
  res.json({ total: count() });
}

export async function limits(req: Request, res: Response) {
  res.json(await execute(() => service.limits())(req.query));
}

export async function blind(req: Request, res: Response) {
  res.json(await execute(count)(req.query));
}

export async function devices(req: Request, res: Response) {
  res.json(await service.devices(req.params.id));
}

export const router = Router();
router.post("/auth/restore", restore);
router.post("/auth/logout", logout);
router.get("/auth/version", version);
router.get("/auth/metric", metric);
router.get("/auth/limits", limits);
router.get("/auth/blind", blind);
router.get("/auth/:id/devices", devices);
