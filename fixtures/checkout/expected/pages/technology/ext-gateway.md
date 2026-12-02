---
id: ext-gateway
type: ext
name: Pasarela de pagos
summary: Proveedor externo que procesa tarjetas y notifica el resultado por webhook.
aliases: [gateway, payment gateway]
status: active
origin: curated
updated: 2026-11-15
verified: 2026-11-15
relations:
  - { verb: calls, target: svc-payments, endpoint: "POST /webhooks/gateway", evidence: "repo-shop:apps/payments/src/routes/webhooks.ts#L7", origin: curated }
---

# Pasarela de pagos

Sistema de terceros. La arista hacia pagos es el webhook de confirmación, y su evidencia es el handler que lo recibe.

<!-- brain:backlinks:start -->
## Backlinks

- [[svc-payments]] · calls
- [[svc-payments:POST:/payments]] · calls
<!-- brain:backlinks:end -->
