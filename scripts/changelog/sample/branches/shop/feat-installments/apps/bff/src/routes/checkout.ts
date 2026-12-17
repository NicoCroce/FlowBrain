import { Router, type Request, type Response } from "express";
import { createPayment } from "../clients/payments.js";

export interface CheckoutRequest {
  cartId: string;
  paymentMethod: string;
  installments?: number;
}

const MAX_INSTALLMENTS = 12;

/** In how many installments it is charged: one if none was asked for. */
export function installmentsOf(asked: number | undefined): number {
  if (asked === undefined) return 1;
  if (asked < 1 || asked > MAX_INSTALLMENTS) throw new Error("rejected: between 1 and 12 installments");
  return asked;
}

export interface CheckoutResponse {
  status: 'approved' | 'rejected' | 'pending';
  orderId: string;
}

export async function postCheckout(req: Request<{}, CheckoutResponse, CheckoutRequest>, res: Response<CheckoutResponse>) {
  const payment = await createPayment({ orderId: req.body.cartId, amount: 100, currency: "ARS", paymentMethod: req.body.paymentMethod, installments: installmentsOf(req.body.installments) });
  res.json({ orderId: payment.orderId, status: payment.status });
}

export const router = Router();
router.post("/checkout", postCheckout);
