import { confirmarCheckout, type CheckoutRequest } from "../api/checkout";

export function useCheckout() {
  return {
    confirmar: (pedido: CheckoutRequest) => {
      if (!pedido.medioDePago) throw new Error("Elegí un medio de pago");
      return confirmarCheckout(pedido);
    },
  };
}
