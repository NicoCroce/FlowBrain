---
id: feat-checkout
type: feat
name: Checkout
summary: The customer pays for the cart and gets the order with the payment status.
aliases: [Checkout]
code:
  - repo-shop:apps/web/src/pages/Checkout.tsx
  - repo-shop:apps/web/src/hooks/useCheckout.ts
  - repo-shop:apps/web/src/api/checkout.ts
  - repo-shop:apps/bff/src/routes/checkout.ts
  - repo-shop:apps/bff/src/clients/payments.ts
  - repo-shop:apps/payments/src/routes/payments.ts
  - repo-shop:apps/payments/src/clients/gateway.ts
specs:
  - id: payment-method-required
    text: You cannot pay without choosing a payment method.
    type: product
    files:
      - repo-shop:apps/web/src/hooks/useCheckout.ts#L6
    status: proposed
  - id: order-with-status
    text: After paying, the customer gets the order with the payment status.
    type: product
    files:
      - repo-shop:apps/bff/src/routes/checkout.ts#L14
    tests:
      - repo-shop:apps/bff/test/checkout.test.ts::devuelve el pedido con el estado del pago
    status: proposed
  - id: charged-in-pesos
    text: Orders are charged in Argentine pesos.
    type: business
    files:
      - repo-shop:apps/bff/src/routes/checkout.ts#L15
    tests:
      - repo-shop:apps/bff/test/checkout.test.ts::cobra en pesos
    status: confirmed
  - id: pending-until-webhook
    text: A payment stays pending until the payment gateway confirms it.
    type: business
    files:
      - repo-shop:apps/payments/src/routes/payments.ts#L20
    status: proposed
  - id: rejected-card
    text: If the gateway rejects the charge, no payment is recorded.
    type: business
    files:
      - repo-shop:apps/payments/src/routes/payments.ts#L15
    status: proposed
cases:
  - id: pay-order
    name: Pay for the cart
    who: Customer with items in the cart
    specs: [payment-method-required, order-with-status, charged-in-pesos]
  - id: record-payment
    name: Record the payment
    who: Store
    specs: [pending-until-webhook, rejected-card]
---
# Checkout

The customer confirms the cart, chooses a payment method and pays. The store charges through the payment gateway and
records the payment as pending until the gateway confirms it.

<!-- brain:backlinks:start -->
## Backlinks

- [[svc-bff]] · implements
- [[svc-bff:POST:/checkout]] · implements
- [[svc-bff:screen:/checkout]] · implements
- [[svc-payments]] · implements
- [[svc-payments:POST:/payments]] · implements
- [[svc-web]] · implements
<!-- brain:backlinks:end -->
