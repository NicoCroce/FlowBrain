import express from "express";
import { createOrder, listOrders } from "./orders";

const app = express();
app.post("/orders", createOrder);
app.get("/orders", listOrders);
app.listen(3000);
