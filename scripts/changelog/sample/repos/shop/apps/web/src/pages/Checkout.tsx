import { useNavigate } from "react-router-dom";
import { useCheckout } from "../hooks/useCheckout";

export function Checkout() {
  const navigate = useNavigate();
  const { confirm } = useCheckout();
  const pay = async () => {
    await confirm({ cartId: "c1", paymentMethod: "card" });
    navigate("/cart");
  };
  return <button onClick={pay}>Pagar</button>;
}
