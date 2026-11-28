import axios from "axios";

const CATALOGO_URL = "http://catalogo:3001";

export async function leerProducto(id: string): Promise<{ id: string }> {
  const res = await axios.get<{ id: string }>(`${CATALOGO_URL}/productos/${id}`);
  return res.data;
}
