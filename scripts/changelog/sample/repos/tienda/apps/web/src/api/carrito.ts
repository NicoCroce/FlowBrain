const BFF_URL = import.meta.env.VITE_BFF_URL;

export async function leerCarrito(id: string): Promise<unknown> {
  const res = await fetch(`${BFF_URL}/carrito/${id}`);
  return res.json();
}
