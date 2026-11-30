---
id: feat-reembolsos
tipo: feat
nombre: Refunds and cancellations
resumen: The store refunds an approved payment or cancels a pending one, with its reason.
aliases: [Refunds, Reembolsos]
codigo:
  - repo-tienda:apps/payments/src/routes/operaciones.ts
  - repo-tienda:apps/payments/src/services/pagos.ts
  - repo-tienda:apps/payments/src/usecases/ejecutor.ts
  - repo-tienda:apps/payments/src/usecases/ReembolsarPago.ts
  - repo-tienda:apps/payments/src/usecases/CancelarPago.ts
especificaciones:
  - id: refund-only-approved
    texto: Only an approved payment can be refunded.
    tipo: negocio
    archivos:
      - repo-tienda:apps/payments/src/usecases/ReembolsarPago.ts#L8
    estado: propuesta
  - id: refund-recorded
    texto: A refund records the amount and the reason, and marks the payment as refunded.
    tipo: negocio
    archivos:
      - repo-tienda:apps/payments/src/usecases/ReembolsarPago.ts#L9
    estado: propuesta
  - id: cancel-with-reason
    texto: A cancelled payment keeps the reason it was cancelled for.
    tipo: negocio
    archivos:
      - repo-tienda:apps/payments/src/usecases/CancelarPago.ts#L7
    estado: propuesta
casos:
  - id: refund-payment
    nombre: Refund a payment
    quien: Store
    especificaciones: [refund-only-approved, refund-recorded]
  - id: cancel-payment
    nombre: Cancel a payment
    quien: Store
    especificaciones: [cancel-with-reason]
---
# Refunds and cancellations

The store refunds an approved payment or cancels a pending one. Both operations run through the same generic
executor (`ejecutar`), which runs the use case each endpoint passes it.
