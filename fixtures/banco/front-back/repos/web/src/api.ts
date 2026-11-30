import axios from "axios";

const API_URL = import.meta.env.VITE_API_URL;

export const http = axios.create({ baseURL: API_URL });

export interface Book {
  id: number;
  title: string;
  author: string;
  isbn: string;
  available?: boolean;
}

export interface Loan {
  id: number;
  book_id: number;
  due_at: string;
}

export async function fetchBook(id: number): Promise<Book> {
  const res = await fetch(`${API_URL}/api/books/${id}`);
  if (!res.ok) throw new Error(`book ${id}: ${res.status}`);
  return res.json();
}

export async function createBook(input: { title: string; author: string; isbn: string }): Promise<{ id: number }> {
  const { data } = await http.post<{ id: number }>("/api/books", input);
  return data;
}

// Servicio de portadas de un tercero: misma ruta que un endpoint propio, pero otro host.
export async function fetchCover(isbn: string): Promise<string | null> {
  const res = await fetch(`https://openlib.otrotercero.com/api/books?isbn=${isbn}`);
  if (!res.ok) return null;
  const body = await res.json();
  return body.coverUrl ?? null;
}

export async function getMyLoans(memberId: number): Promise<Loan[]> {
  const { data } = await http.get<Loan[]>("/api/loans", { headers: memberHeaders(memberId) });
  return data;
}

export async function borrowBook(memberId: number, bookId: number): Promise<void> {
  await http.post("/api/loans", { bookId }, { headers: memberHeaders(memberId) });
}

export async function returnLoan(memberId: number, loanId: number): Promise<void> {
  await http.delete(`/api/loans/${loanId}`, { headers: memberHeaders(memberId) });
}

// El back no tiene esta ruta: la renovación de préstamos nunca se implementó.
export async function renewLoan(memberId: number, loanId: number): Promise<void> {
  await http.post(`/api/loans/${loanId}/renew`, null, { headers: memberHeaders(memberId) });
}

function memberHeaders(memberId: number): Record<string, string> {
  return { "x-member-id": String(memberId) };
}
