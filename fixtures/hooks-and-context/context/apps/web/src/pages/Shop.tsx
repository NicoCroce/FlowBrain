import { useContext } from "react";
import { CartContext, useCart } from "../context/Cart";

export function Shop() {
  const cart = useContext(CartContext)!;
  const { clear } = useCart();
  return (
    <div>
      <button onClick={() => cart.add("1")} />
      <button onClick={clear} />
    </div>
  );
}
