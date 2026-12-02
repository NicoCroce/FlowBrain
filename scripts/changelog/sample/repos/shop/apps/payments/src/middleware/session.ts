import type { NextFunction, Request, Response } from "express";

/** Solo deja pasar pedidos con una sesión: sin el encabezado, responde 401. */
export function requireSession(req: Request, res: Response, next: NextFunction) {
  if (!req.headers.authorization) return res.status(401).json({ error: "sin sesión" });
  next();
}
