---
id: feat-checkout
type: feat
name: Checkout
summary: El cliente confirma el carrito, paga con tarjeta y recibe el estado del pedido.
aliases: [purchase, cart payment]
status: active
origin: curated
updated: 2026-11-15
verified: 2026-11-15
---

# Checkout

El cliente confirma el carrito y elige un medio de pago. Recibe una respuesta inmediata (aprobado, rechazado o pendiente). Si queda pendiente, la confirmación final llega después por webhook de la pasarela.

<!-- brain:backlinks:start -->
## Backlinks

- [[svc-bff]] · implements
- [[svc-payments]] · implements
- [[svc-web]] · implements
<!-- brain:backlinks:end -->
