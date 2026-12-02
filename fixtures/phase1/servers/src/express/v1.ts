import { Router } from "express";
import { svc } from "../service";

function register(r: Router) {
  r.get("/health", (_q, s) => s.send(svc.health()));
}

export function createV1() {
  const r = Router();
  register(r);
  return r;
}
