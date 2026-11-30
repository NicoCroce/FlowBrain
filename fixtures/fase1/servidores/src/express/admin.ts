import { Router } from "express";
import { svc } from "../servicio";

const admin = Router();
const reportes = Router();
reportes.get("/diario", (_q, s) => s.json(svc.items()));
admin.use("/reportes", reportes);
export default admin;
