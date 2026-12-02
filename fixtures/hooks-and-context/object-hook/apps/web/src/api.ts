export interface Order {
  id: string;
  total: number;
}

export const api = {
  create: (p: Order) => fetch("/api/orders", { method: "POST", body: JSON.stringify(p) }),
};
