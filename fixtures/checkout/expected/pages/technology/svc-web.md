---
id: svc-web
type: svc
name: Web de la tienda
summary: SPA donde el cliente arma el carrito y paga.
aliases: [web, storefront]
status: active
origin: curated
updated: 2026-11-15
verified: 2026-11-15
technology: [typescript, react, vite]
lives_in: [repo-shop]
entry_points:
  startup: apps/web/src/main.tsx
  http_clients: apps/web/src/api/
relations:
  - { verb: calls, target: svc-bff, endpoint: "POST /checkout", evidence: "repo-shop:apps/web/src/api/checkout.ts#L9", origin: inferred }
  - { verb: implements, target: feat-checkout, origin: curated }
---

# Web de la tienda

La URL base del BFF sale de una variable de entorno (`VITE_BFF_URL`) y la ruta es literal. Por eso el parser no puede afirmar el destino y la arista queda como `inferred`.

<!-- brain:backlinks:start -->
## Backlinks

_Sin backlinks._
<!-- brain:backlinks:end -->
