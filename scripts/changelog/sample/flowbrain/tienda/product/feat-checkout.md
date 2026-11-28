---
id: feat-checkout
tipo: feat
nombre: Checkout
resumen: The customer pays for the cart and gets the order with the payment status.
aliases: [Checkout]
codigo:
  - repo-tienda:apps/web/src/pages/Checkout.tsx
  - repo-tienda:apps/web/src/hooks/useCheckout.ts
  - repo-tienda:apps/web/src/api/checkout.ts
  - repo-tienda:apps/bff/src/routes/checkout.ts
  - repo-tienda:apps/bff/src/clients/payments.ts
  - repo-tienda:apps/payments/src/routes/payments.ts
  - repo-tienda:apps/payments/src/clients/pasarela.ts
especificaciones:
  - id: payment-method-required
    texto: You cannot pay without choosing a payment method.
    tipo: producto
    archivos:
      - repo-tienda:apps/web/src/hooks/useCheckout.ts#L6
    estado: propuesta
  - id: order-with-status
    texto: After paying, the customer gets the order with the payment status.
    tipo: producto
    archivos:
      - repo-tienda:apps/bff/src/routes/checkout.ts#L14
    tests:
      - repo-tienda:apps/bff/test/checkout.test.ts::devuelve el pedido con el estado del pago
    estado: propuesta
  - id: charged-in-pesos
    texto: Orders are charged in Argentine pesos.
    tipo: negocio
    archivos:
      - repo-tienda:apps/bff/src/routes/checkout.ts#L15
    tests:
      - repo-tienda:apps/bff/test/checkout.test.ts::cobra en pesos
    estado: confirmada
  - id: pending-until-webhook
    texto: A payment stays pending until the payment gateway confirms it.
    tipo: negocio
    archivos:
      - repo-tienda:apps/payments/src/routes/payments.ts#L20
    estado: propuesta
  - id: rejected-card
    texto: If the gateway rejects the charge, no payment is recorded.
    tipo: negocio
    archivos:
      - repo-tienda:apps/payments/src/routes/payments.ts#L15
    estado: propuesta
casos:
  - id: pay-order
    nombre: Pay for the cart
    quien: Customer with items in the cart
    especificaciones: [payment-method-required, order-with-status, charged-in-pesos]
  - id: record-payment
    nombre: Record the payment
    quien: Store
    especificaciones: [pending-until-webhook, rejected-card]
---
# Checkout

The customer confirms the cart, chooses a payment method and pays. The store charges through the payment gateway and
records the payment as pending until the gateway confirms it.

<!-- brain:backlinks:inicio -->
## Backlinks

- [[svc-bff]] · implementa
- [[svc-bff:POST:/checkout]] · implementa
- [[svc-bff:pantalla:/checkout]] · implementa
- [[svc-payments]] · implementa
- [[svc-payments:POST:/payments]] · implementa
- [[svc-web]] · implementa
<!-- brain:backlinks:fin -->
