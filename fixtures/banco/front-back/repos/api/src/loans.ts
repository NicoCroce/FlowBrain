import { pool } from "./db";

export async function loansOf(memberId: number) {
  const r = await pool.query("SELECT id, book_id, due_at FROM loans WHERE member_id = $1 AND returned_at IS NULL", [memberId]);
  return r.rows;
}

export async function borrow(memberId: number, bookId: number): Promise<void> {
  const book = await pool.query("SELECT available FROM books WHERE id = $1", [bookId]);
  if (!book.rows[0]?.available) throw new Error("book not available");
  await pool.query("INSERT INTO loans (member_id, book_id, due_at) VALUES ($1, $2, now() + interval '14 days')", [memberId, bookId]);
  await pool.query("UPDATE books SET available = false WHERE id = $1", [bookId]);
}

export async function giveBack(loanId: number): Promise<void> {
  await pool.query("UPDATE loans SET returned_at = now() WHERE id = $1", [loanId]);
}
