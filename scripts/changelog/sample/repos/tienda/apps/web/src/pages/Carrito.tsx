import { useNavigate } from "react-router-dom";
import { leerCarrito } from "../api/carrito";

export function Carrito() {
  const navigate = useNavigate();
  void leerCarrito("c1");
  return <button onClick={() => navigate("/checkout")}>Ir a pagar</button>;
}
