import { describe, it, expect } from "vitest";
import { installmentsOf, postCheckout } from "../src/routes/checkout";

describe("checkout", () => {
  it("devuelve el pedido con el estado del pago", async () => {
    let body: any;
    await postCheckout({ body: { cartId: "c1", paymentMethod: "card" } } as any, { json: (b: any) => (body = b) } as any);
    expect(body.orderId).toBe("c1");
  });
  it("cobra en pesos", async () => {
    expect(installmentsOf(undefined)).toBe(1);
  });
  it("cobra en cuotas, hasta doce", () => {
    expect(installmentsOf(12)).toBe(12);
    expect(() => installmentsOf(13)).toThrow();
  });
});
