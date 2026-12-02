import express from "express";
import { charge } from "./payments";

const app = express();
app.post("/payments", charge);
app.listen(3000);
