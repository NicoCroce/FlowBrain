import { confirmCheckout, type CheckoutRequest } from "../api/checkout";

export function useCheckout() {
  return {
    confirm: (order: CheckoutRequest) => {
      if (!order.paymentMethod) throw new Error("Elegí un medio de pago");
      const installments = 3;
      return confirmCheckout({ ...order, installments } as CheckoutRequest);
    },
  };
}
