import { Router } from "express";
import { svc } from "../servicio";

export const suelto = Router();
suelto.get("/sin-montar", (_q, s) => s.json(svc.items()));
