import ky from "ky";

export interface NewOrder {
  productId: string;
  count: number;
}

export interface Order {
  id: string;
  status: string;
  total: number;
}

const api = ky.create({ prefixUrl: import.meta.env.VITE_API_URL });
const conToken = api.extend({ headers: { Authorization: "x" } });

export const list = (page: number) => api.get("orders", { searchParams: { page } }).json<Order[]>();
export const ver = (id: string) => api.get<Order>(`orders/${id}`).json();
export const create = (p: NewOrder) => api.post("orders", { json: p }).json<Order>();
export const change = (id: string) => conToken(`orders/${id}`, { method: "put", json: { status: "ready" } });
export const remove = (id: string) => ky.delete(`https://orders.example.com/orders/${id}`);
export const built = (target: () => string) => ky.get(target());
