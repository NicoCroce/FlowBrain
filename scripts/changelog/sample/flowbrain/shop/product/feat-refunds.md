---
id: feat-refunds
type: feat
name: Refunds and cancellations
summary: The store refunds an approved payment or cancels a pending one, with its reason.
aliases: [Refunds, Returns]
code:
  - repo-shop:apps/payments/src/routes/operations.ts
  - repo-shop:apps/payments/src/services/payments.ts
  - repo-shop:apps/payments/src/usecases/executor.ts
  - repo-shop:apps/payments/src/usecases/RefundPayment.ts
  - repo-shop:apps/payments/src/usecases/CancelPayment.ts
specs:
  - id: refund-only-approved
    text: Only an approved payment can be refunded.
    type: business
    files:
      - repo-shop:apps/payments/src/usecases/RefundPayment.ts#L8
    status: proposed
  - id: refund-recorded
    text: A refund records the amount and the reason, and marks the payment as refunded.
    type: business
    files:
      - repo-shop:apps/payments/src/usecases/RefundPayment.ts#L9
    status: proposed
  - id: cancel-with-reason
    text: A cancelled payment keeps the reason it was cancelled for.
    type: business
    files:
      - repo-shop:apps/payments/src/usecases/CancelPayment.ts#L7
    status: proposed
cases:
  - id: refund-payment
    name: Refund a payment
    who: Store
    specs: [refund-only-approved, refund-recorded]
  - id: cancel-payment
    name: Cancel a payment
    who: Store
    specs: [cancel-with-reason]
---
# Refunds and cancellations

The store refunds an approved payment or cancels a pending one. Both operations run through the same generic
executor (`execute`), which runs the use case each endpoint passes it.
