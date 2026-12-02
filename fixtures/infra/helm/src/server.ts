import express from "express";
const app = express();
app.get("/catalog/items", (_req, res) => res.json([]));
app.get("/catalog/items/:id", (_req, res) => res.json({}));
app.get("/metrics", (_req, res) => res.send(""));
app.listen(8080);
