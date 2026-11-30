import express from "express";
import { expressjwt } from "express-jwt";
import { currentUser, requireCurrentUser } from "./auth";

const app = express();
app.use(currentUser);
app.use(expressjwt({ secret: "s", algorithms: ["HS256"] }).unless({ path: ["/login", /^\/publico/, { url: "/salud", methods: ["GET"] }] }));
app.post("/login", (_q, s) => s.json({}));
app.get("/publico/precios", (_q, s) => s.json([]));
app.get("/salud", (_q, s) => s.send("ok"));
app.post("/salud", (_q, s) => s.send("ok"));
app.get("/perfil", requireCurrentUser, (_q, s) => s.json({}));
