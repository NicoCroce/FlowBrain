import axios from "axios";

const api = axios.create({ baseURL: import.meta.env.VITE_API_URL });

export interface NewOrder {
  productId: string;
  count: number;
  note?: string;
  coupon: string;
}

export interface Order {
  id: string;
  status: string;
  total: number;
  estimatedDelivery: string;
}

export interface FilterOrders {
  page: number;
  order?: string;
}

export async function createOrder(p: NewOrder) {
  const { data } = await api.post<Order>("/orders", p);
  return data;
}

export async function listOrders(f: FilterOrders) {
  const { data } = await api.get<{ items: Order[]; total: number }>("/orders", { params: f });
  return data;
}

export async function uploadPhoto(id: string, file: FormData) {
  await api.post(`/orders/${id}/photo`, file);
}

export async function verOrder(id: string) {
  const { data } = await api.get<Order>(`/orders/${id}`);
  return data;
}

export async function confirmOrder(id: string) {
  await api.post(`/orders/${id}/confirm`);
}

export async function findOrders(text: string, order?: string) {
  const { data } = await api.get<{ items: Order[]; total: number }>(`/find?q=${text}&limit=10`, order ? { params: { order } } : undefined);
  return data;
}

export async function forgotKey(email: string) {
  await api.put("/key", `email=${encodeURIComponent(email)}`);
}

interface Envelope<T> {
  ok: boolean;
  data: T;
}

async function request<T>(url: string): Promise<T> {
  const { data } = await api.get<Envelope<T>>(url);
  return data.data;
}

async function fetch<T>(url: string) {
  return api.get<T>(url);
}

export const wrappedOrder = () => request<Order>("/orders/1");
export const orderDirecto = () => fetch<Order>("/orders/2");
