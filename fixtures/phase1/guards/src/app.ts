import express from "express";
import { expressjwt } from "express-jwt";
import { currentUser, requireCurrentUser } from "./auth";

const app = express();
app.use(currentUser);
app.use(expressjwt({ secret: "s", algorithms: ["HS256"] }).unless({ path: ["/login", /^\/public/, { url: "/health", methods: ["GET"] }] }));
app.post("/login", (_q, s) => s.json({}));
app.get("/public/prices", (_q, s) => s.json([]));
app.get("/health", (_q, s) => s.send("ok"));
app.post("/health", (_q, s) => s.send("ok"));
app.get("/profile", requireCurrentUser, (_q, s) => s.json({}));
