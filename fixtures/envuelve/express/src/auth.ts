import type { NextFunction, Request, Response } from "express";

export function requireAuth(req: Request, res: Response, next: NextFunction) {
  if (!req.headers.authorization) return res.status(401).end();
  next();
}

export const validateBody = (schema: unknown) => (req: Request, _res: Response, next: NextFunction) => {
  void schema;
  void req;
  next();
};

export const asyncHandler = (fn: (req: Request, res: Response) => Promise<unknown>) => (req: Request, res: Response) => fn(req, res);
