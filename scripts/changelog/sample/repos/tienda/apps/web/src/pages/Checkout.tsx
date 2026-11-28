import { useNavigate } from "react-router-dom";
import { useCheckout } from "../hooks/useCheckout";

export function Checkout() {
  const navigate = useNavigate();
  const { confirmar } = useCheckout();
  const pagar = async () => {
    await confirmar({ carritoId: "c1", medioDePago: "tarjeta" });
    navigate("/carrito");
  };
  return <button onClick={pagar}>Pagar</button>;
}
