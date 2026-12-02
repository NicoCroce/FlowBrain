import { renewLoan, returnLoan } from "../api";
import { useLoans } from "../hooks/useLoans";

export function MyLoans({ memberId }: { memberId: number }) {
  const { loans, reload } = useLoans(memberId);
  return (
    <section>
      <h2>Mis loans</h2>
      {loans.map((l) => (
        <div key={l.id}>
          Book {l.book_id}, vence {l.due_at}
          <button onClick={() => returnLoan(memberId, l.id).then(reload)}>Devolver</button>
          <button onClick={() => renewLoan(memberId, l.id).then(reload)}>Renovar</button>
        </div>
      ))}
    </section>
  );
}
