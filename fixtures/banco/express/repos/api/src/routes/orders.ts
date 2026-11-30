import { Router } from "express";
import { OrderService } from "../services/order-service";

const orders = new OrderService();
export const ordersRouter = Router();

ordersRouter.get("/", async (req, res) => {
  res.json(await orders.history(Number(req.query.userId)));
});

ordersRouter.post("/", async (req, res) => {
  const legacy: any = req.app.locals.legacyBilling;
  legacy.charge(req.body.total);
  res.status(201).json(await orders.place(req.body.userId, req.body.total));
});
