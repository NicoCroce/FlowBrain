import express from "express";
import { requestLog, requireAuth } from "./middleware/auth";
import { ordersRouter } from "./routes/orders";
import { usersRouter } from "./routes/users";

const app = express();
app.use(express.json());
app.use(requestLog);

app.get("/health", (_req, res) => {
  res.json({ ok: true });
});

app.use("/api/users", usersRouter);
app.use("/api/orders", requireAuth, ordersRouter);

app.listen(3000);
