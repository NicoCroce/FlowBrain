import { useEffect } from "react";
import { useOrders } from "../hooks/useOrders";

function send(o: { record: (p: { id: string; total: number }) => Promise<void> }) {
  return o.record({ id: "1", total: 0 });
}

export function Orders() {
  const { list, load, save: record } = useOrders();
  useEffect(() => {
    load();
  }, []);
  return <button onClick={() => send({ record })} />;
}
