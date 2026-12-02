---
id: svc-bff
type: svc
name: BFF de la tienda
summary: Backend-for-frontend que orquesta el checkout para la web.
aliases: [bff, backend for frontend]
status: active
origin: curated
updated: 2026-11-15
verified: 2026-11-15
technology: [typescript, express]
lives_in: [repo-shop]
entry_points:
  startup: apps/bff/src/main.ts
  http_routes: apps/bff/src/routes/
  external_clients: apps/bff/src/clients/
relations:
  - { verb: calls, target: svc-payments, endpoint: "POST /payments", evidence: "repo-shop:apps/bff/src/clients/payments.ts#L11", origin: parser }
  - { verb: implements, target: feat-checkout, origin: curated }
---

# BFF de la tienda

Recibe `POST /checkout`, valida el carrito y le pide a pagos que cobre el pedido.

<!-- brain:backlinks:start -->
## Backlinks

- [[svc-web]] · calls · POST /checkout
<!-- brain:backlinks:end -->
