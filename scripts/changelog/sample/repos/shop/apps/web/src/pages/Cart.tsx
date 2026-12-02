import { useNavigate } from "react-router-dom";
import { readCart } from "../api/cart";

export function Cart() {
  const navigate = useNavigate();
  void readCart("c1");
  return <button onClick={() => navigate("/checkout")}>Ir a pagar</button>;
}
