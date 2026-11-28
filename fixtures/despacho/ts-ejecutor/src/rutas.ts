import { Router, type Request, type Response } from "express";
import { servicio } from "./servicios.js";

export async function crearPedido(req: Request, res: Response) {
  await servicio.crear(req.body.id);
  res.status(201).end();
}

export async function cerrarSesion(req: Request, res: Response) {
  await servicio.cerrar(req.params.id);
  res.status(204).end();
}

export async function auditar(req: Request, res: Response) {
  await servicio.auditar(req.body.evento);
  res.status(204).end();
}

export async function archivarPedido(req: Request, res: Response) {
  await servicio.archivar(req.params.id);
  res.status(204).end();
}

export async function porTipo(req: Request, res: Response) {
  await servicio.porTipo(req.params.tipo, {});
  res.status(204).end();
}

export const router = Router();
router.post("/pedidos", crearPedido);
router.delete("/sesiones/:id", cerrarSesion);
router.post("/auditoria", auditar);
router.post("/pedidos/:id/archivar", archivarPedido);
router.post("/casos/:tipo", porTipo);
