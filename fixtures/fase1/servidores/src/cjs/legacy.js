const express = require("express");
const svc = require("./svc");

const app = express();
app.get("/legacy/items", (req, res) => res.json(svc.listar()));
app.post("/legacy/remota", (req, res) => res.json(svc.remota()));
module.exports = app;
