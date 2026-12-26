import express from "express";
import { CreateOrderSchema } from "./schemas";
import { validate } from "./validate";

interface Order {
  id: string;
  total: number;
  paidAt: Date | null;
}

const app = express();

app.post("/orders", async (req, res) => {
  const input = CreateOrderSchema.parse(req.body);
  const order: Order = { id: input.email, total: input.lines.length, paidAt: null };
  res.json(order);
});

app.post("/orders/checked", validate({ body: CreateOrderSchema }), (req, res) => {
  const orders: Order[] = [];
  res.json(orders);
});

app.get("/health", (req, res) => {
  res.send("ok");
});

app.listen(3000);
