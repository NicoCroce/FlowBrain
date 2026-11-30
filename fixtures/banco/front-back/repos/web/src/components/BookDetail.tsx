import { useBook } from "../hooks/useBooks";

export function BookDetail({ id }: { id: number }) {
  const { book, cover } = useBook(id);
  if (!book) return <p>Cargando…</p>;
  return (
    <article>
      {cover && <img src={cover} alt="" width={120} />}
      <h2>{book.title}</h2>
      <p>{book.author}</p>
      <p>{book.available ? "Disponible" : "Prestado"}</p>
    </article>
  );
}
