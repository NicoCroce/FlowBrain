import axios from "axios";

const CATALOG_URL = "http://catalog:3001";

export async function readProduct(id: string): Promise<{ id: string }> {
  const res = await axios.get<{ id: string }>(`${CATALOG_URL}/products/${id}`);
  return res.data;
}

export async function readStock(id: string): Promise<{ stock: number }> {
  const res = await axios.get<{ stock: number }>(`${CATALOG_URL}/stock/${id}`);
  return res.data;
}
