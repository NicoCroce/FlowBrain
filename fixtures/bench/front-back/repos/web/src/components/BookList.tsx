import { borrowBook } from "../api";
import { useBooks } from "../hooks/useBooks";

export function BookList({ memberId, onSelect }: { memberId: number; onSelect: (id: number) => void }) {
  const books = useBooks();
  return (
    <ul>
      {books.map((b) => (
        <li key={b.id}>
          <button onClick={() => onSelect(b.id)}>{b.title}</button> — {b.author}
          <button onClick={() => borrowBook(memberId, b.id)}>Request</button>
        </li>
      ))}
    </ul>
  );
}
