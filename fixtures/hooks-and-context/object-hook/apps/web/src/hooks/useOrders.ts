import { useState } from "react";
import { api, type Order } from "../api";

/** El hook arma el objeto: la pantalla lo desestructura o usa sus métodos. */
export function useOrders() {
  const [list, setList] = useState<Order[]>([]);
  const load = async () => {
    const r = await fetch("/api/orders");
    setList(await r.json());
  };
  async function save(p: Order) {
    await api.create(p);
  }
  return {
    list,
    load,
    save,
    delete: (id: string) => fetch(`/api/orders/${id}`, { method: "DELETE" }),
  };
}
