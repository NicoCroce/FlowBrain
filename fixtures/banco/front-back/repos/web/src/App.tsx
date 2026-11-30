import { useState } from "react";
import { BookDetail } from "./components/BookDetail";
import { BookList } from "./components/BookList";
import { MyLoans } from "./components/MyLoans";

const MEMBER_ID = 1;

export function App() {
  const [selected, setSelected] = useState<number | null>(null);
  return (
    <main>
      <BookList memberId={MEMBER_ID} onSelect={setSelected} />
      {selected !== null && <BookDetail id={selected} />}
      <MyLoans memberId={MEMBER_ID} />
    </main>
  );
}
