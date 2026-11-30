import express from "express";
import users from "./users";
import admin from "./admin";
import { crearV1 } from "./v1";

const app = express();
app.use("/api/users", users);
app.use("/api", crearV1());
app.use("/admin", admin);
app.listen(3000);
