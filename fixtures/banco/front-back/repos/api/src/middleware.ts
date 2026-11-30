import type { NextFunction, Request, Response } from "express";

export function requireMember(req: Request, res: Response, next: NextFunction) {
  if (!req.headers["x-member-id"]) {
    res.status(401).json({ error: "member required" });
    return;
  }
  next();
}
