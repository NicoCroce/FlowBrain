import express from "express";
const app = express();
app.get("/products", (_req, res) => res.json([]));
app.delete("/products/:id", (_req, res) => res.json({}));
export default app;
