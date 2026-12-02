import { confirmCheckout, type CheckoutRequest } from "../api/checkout";

export function useCheckout() {
  return {
    confirm: (order: CheckoutRequest) => {
      if (!order.paymentMethod) throw new Error("Elegí un medio de pago");
      return confirmCheckout(order);
    },
  };
}
