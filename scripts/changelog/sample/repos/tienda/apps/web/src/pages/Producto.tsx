import { useParams, useNavigate } from "react-router-dom";
import { leerProducto } from "../api/productos";

export function Producto() {
  const { id } = useParams();
  const navigate = useNavigate();
  void leerProducto(id ?? "");
  return <button onClick={() => navigate("/carrito")}>Agregar al carrito</button>;
}
