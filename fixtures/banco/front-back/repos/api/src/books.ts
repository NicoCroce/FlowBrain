import type { Request, Response } from "express";
import { pool } from "./db";

export async function listBooks(_req: Request, res: Response) {
  const r = await pool.query("SELECT id, title, author FROM books ORDER BY title");
  res.json(r.rows);
}

export async function getBook(req: Request, res: Response) {
  const r = await pool.query("SELECT id, title, author, isbn, available FROM books WHERE id = $1", [req.params.id]);
  if (!r.rows[0]) {
    res.status(404).end();
    return;
  }
  res.json(r.rows[0]);
}

export async function createBook(req: Request, res: Response) {
  const { title, author, isbn } = req.body;
  const r = await pool.query("INSERT INTO books (title, author, isbn) VALUES ($1, $2, $3) RETURNING id", [title, author, isbn]);
  res.status(201).json({ id: r.rows[0].id });
}
