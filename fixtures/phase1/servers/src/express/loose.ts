import { Router } from "express";
import { svc } from "../service";

export const loose = Router();
loose.get("/unmounted", (_q, s) => s.json(svc.items()));
