const BFF_URL = import.meta.env.VITE_BFF_URL;

export async function leerProducto(id: string): Promise<unknown> {
  const res = await fetch(`${BFF_URL}/productos/${id}`);
  return res.json();
}
