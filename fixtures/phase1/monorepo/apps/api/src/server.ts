import express from "express";
import { UsersController } from "./users/users.controller";

const app = express();
const ctrl = new UsersController();
app.get("/users/:id", (req, res) => res.json(ctrl.ver(req.params.id)));
