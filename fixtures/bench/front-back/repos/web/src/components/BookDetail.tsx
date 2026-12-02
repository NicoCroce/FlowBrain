import { useBook } from "../hooks/useBooks";

export function BookDetail({ id }: { id: number }) {
  const { book, cover } = useBook(id);
  if (!book) return <p>Loading…</p>;
  return (
    <article>
      {cover && <img src={cover} alt="" width={120} />}
      <h2>{book.title}</h2>
      <p>{book.author}</p>
      <p>{book.available ? "Available" : "Borrowed"}</p>
    </article>
  );
}
