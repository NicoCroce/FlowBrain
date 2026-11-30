import type { NextFunction, Request, Response } from "express";

export function currentUser(req: Request, _res: Response, next: NextFunction) {
  (req as unknown as { usuario?: string }).usuario = req.headers["x-user"] as string | undefined;
  next();
}

export function requireCurrentUser(req: Request, res: Response, next: NextFunction) {
  if (!req.headers["x-user"]) return res.status(401).end();
  next();
}
