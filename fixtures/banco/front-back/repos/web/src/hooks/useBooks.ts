import { useEffect, useState } from "react";
import { fetchBook, fetchCover, type Book } from "../api";

const API_URL = import.meta.env.VITE_API_URL;

export function useBooks(): Book[] {
  const [books, setBooks] = useState<Book[]>([]);
  useEffect(() => {
    fetch(`${API_URL}/api/books`)
      .then((r) => r.json())
      .then(setBooks);
  }, []);
  return books;
}

export function useBook(id: number): { book: Book | null; cover: string | null } {
  const [book, setBook] = useState<Book | null>(null);
  const [cover, setCover] = useState<string | null>(null);
  useEffect(() => {
    fetchBook(id).then(async (b) => {
      setBook(b);
      setCover(await fetchCover(b.isbn));
    });
  }, [id]);
  return { book, cover };
}
