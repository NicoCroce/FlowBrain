const BFF_URL = import.meta.env.VITE_BFF_URL;

export async function readCart(id: string): Promise<unknown> {
  const res = await fetch(`${BFF_URL}/cart/${id}`);
  return res.json();
}
