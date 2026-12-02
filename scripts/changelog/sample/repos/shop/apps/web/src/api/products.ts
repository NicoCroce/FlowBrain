const BFF_URL = import.meta.env.VITE_BFF_URL;

export async function readProduct(id: string): Promise<unknown> {
  const res = await fetch(`${BFF_URL}/products/${id}`);
  return res.json();
}
