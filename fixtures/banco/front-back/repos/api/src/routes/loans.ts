import { Router } from "express";
import { borrow, giveBack, loansOf } from "../loans";

export const loansRouter = Router();

loansRouter.get("/", async (req, res) => {
  res.json(await loansOf(Number(req.headers["x-member-id"])));
});

loansRouter.post("/", async (req, res) => {
  await borrow(Number(req.headers["x-member-id"]), req.body.bookId);
  res.status(201).end();
});

loansRouter.delete("/:id", async (req, res) => {
  await giveBack(Number(req.params.id));
  res.status(204).end();
});
