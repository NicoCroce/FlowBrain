import type { NextFunction, Request, Response } from "express";

export function requireAuth(req: Request, res: Response, next: NextFunction) {
  if (!req.headers.authorization) {
    res.status(401).json({ error: "unauthorized" });
    return;
  }
  next();
}

export function requestLog(req: Request, _res: Response, next: NextFunction) {
  console.log(req.method, req.url);
  next();
}
