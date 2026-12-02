import { Router } from "express";
import { svc } from "../service";

const admin = Router();
const reports = Router();
reports.get("/daily", (_q, s) => s.json(svc.items()));
admin.use("/reports", reports);
export default admin;
