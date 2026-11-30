import { Router } from "express";
import { svc } from "../servicio";

function registrar(r: Router) {
  r.get("/health", (_q, s) => s.send(svc.salud()));
}

export function crearV1() {
  const r = Router();
  registrar(r);
  return r;
}
