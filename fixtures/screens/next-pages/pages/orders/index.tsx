import { useRouter } from "next/router";

export async function loadOrders() {
  const r = await fetch("/api/orders");
  return r.json();
}

export default function Orders() {
  const router = useRouter();
  const open = (id: string) => router.push(`/orders/${id}`);
  loadOrders();
  return <button onClick={() => open("1")}>Ver</button>;
}
