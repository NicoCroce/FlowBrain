import express from "express";
import { cobrar } from "./pagos";

const app = express();
app.post("/pagos", cobrar);
app.listen(3000);
