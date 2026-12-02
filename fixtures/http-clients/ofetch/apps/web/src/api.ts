import { ofetch } from "ofetch";

export interface NewOrder {
  productId: string;
  count: number;
}

export interface Order {
  id: string;
  status: string;
  total: number;
}

const api = ofetch.create({ baseURL: process.env.API_URL });

export const list = (page: number) => $fetch<Order[]>("/orders", { baseURL: process.env.API_URL, query: { page } });
export const create = (p: NewOrder) => api<Order>("/orders", { method: "POST", body: p });
export const remove = (id: string) => api(`/orders/${id}`, { method: "DELETE" });
export const useDetail = (id: string) => useFetch<Order>(() => `/orders/${id}`, { baseURL: process.env.API_URL });
export const useListing = () => useAsyncData("orders", () => $fetch<Order[]>("/orders", { baseURL: process.env.API_URL }));
export const change = (id: string) => useLazyFetch(`/orders/${id}`, { method: "PUT", body: { status: "ready" }, baseURL: process.env.API_URL });
export const built = (target: () => string) => $fetch(target());
