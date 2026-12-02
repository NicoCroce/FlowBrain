const express = require("express");
const svc = require("./svc");

const app = express();
app.get("/legacy/items", (req, res) => res.json(svc.list()));
app.post("/legacy/remote", (req, res) => res.json(svc.remote()));
module.exports = app;
