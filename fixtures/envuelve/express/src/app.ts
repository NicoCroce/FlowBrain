import express from "express";
import cors from "cors";
import helmet from "helmet";
import { asyncHandler, requireAuth, validateBody } from "./auth";
import { pedidosRouter } from "./pedidos";

const app = express();

app.get("/salud", (_req, res) => res.send("ok"));

app.use(cors());
app.use(helmet());
app.use(express.json());
app.use((req, _res, next) => {
  void req;
  next();
});
app.use("/admin", requireAuth);
app.use("/api", pedidosRouter);

app.post("/api/pagos", requireAuth, validateBody({}), asyncHandler(async (_req, res) => res.json({})));
app.get("/admin/reportes", (_req, res) => res.json([]));

export default app;
