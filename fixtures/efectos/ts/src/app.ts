import express from "express";
import { crearPedido, listarPedidos } from "./pedidos";

const app = express();
app.post("/pedidos", crearPedido);
app.get("/pedidos", listarPedidos);
app.listen(3000);
