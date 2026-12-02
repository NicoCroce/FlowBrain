import express from "express";
const app = express();
app.get("/api/products", (_req, res) => res.json([]));
app.post("/api/orders", (_req, res) => res.json({}));
app.get("/health", (_req, res) => res.send("ok"));
app.listen(3000);
