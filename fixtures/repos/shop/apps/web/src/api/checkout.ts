export interface CheckoutRequest {
  cartId: string;
  paymentMethod: string;
}

const BFF_URL = import.meta.env.VITE_BFF_URL;

export async function confirmCheckout(order: CheckoutRequest): Promise<unknown> {
  const res = await fetch(`${BFF_URL}/checkout`, { method: "POST", body: JSON.stringify(order) });
  return res.json();
}
