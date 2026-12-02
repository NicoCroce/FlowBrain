import { useParams, useNavigate } from "react-router-dom";
import { readProduct } from "../api/products";

export function Product() {
  const { id } = useParams();
  const navigate = useNavigate();
  void readProduct(id ?? "");
  return <button onClick={() => navigate("/cart")}>Agregar al carrito</button>;
}
