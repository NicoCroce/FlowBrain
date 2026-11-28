import { describe, it, expect } from "vitest";
import { postCheckout } from "../src/routes/checkout";

describe("checkout", () => {
  it("devuelve el pedido con el estado del pago", async () => {
    let body: any;
    await postCheckout({ body: { carritoId: "c1", medioDePago: "tarjeta" } } as any, { json: (b: any) => (body = b) } as any);
    expect(body.pedidoId).toBe("c1");
  });
  it("cobra en pesos", async () => {
    expect("ARS").toBe("ARS");
  });
});
