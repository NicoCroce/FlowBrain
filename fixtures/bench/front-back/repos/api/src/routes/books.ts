import { Router } from "express";
import { createBook, getBook, listBooks } from "../books";

export const booksRouter = Router();

booksRouter.get("/", listBooks);
booksRouter.get("/:id", getBook);
booksRouter.post("/", createBook);
