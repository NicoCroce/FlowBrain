---
id: svc-payments
type: svc
name: Servicio de pagos
summary: Cobra pedidos a través de la pasarela y registra cada pago.
aliases: [payments]
status: active
origin: curated
updated: 2026-11-15
verified: 2026-11-15
technology: [typescript, express, prisma]
lives_in: [repo-shop]
entry_points:
  startup: apps/payments/src/main.ts
  http_routes: apps/payments/src/routes/
  external_clients: apps/payments/src/clients/
relations:
  - { verb: calls, target: ext-gateway, data: ChargeGateway, evidence: "repo-shop:apps/payments/src/clients/gateway.ts#L8", origin: parser }
  - { verb: writes_to, target: table-payments, data: Payment, evidence: "repo-shop:apps/payments/src/routes/payments.ts#L21", origin: parser }
  - { verb: implements, target: feat-checkout, origin: curated }
---

# Servicio de pagos

Crea el cargo en la pasarela y guarda el pago como `pending`. La pasarela confirma o rechaza después mediante `POST /webhooks/gateway`.

<!-- brain:backlinks:start -->
## Backlinks

- [[ext-gateway]] · calls · POST /webhooks/gateway
- [[svc-bff]] · calls · POST /payments
- [[svc-bff:POST:/checkout]] · calls · POST /payments
<!-- brain:backlinks:end -->
