import { Router, type Request, type Response } from "express";
import { createPayment } from "../clients/payments.js";

export interface CheckoutRequest {
  cartId: string;
  paymentMethod: string;
}

export interface CheckoutResponse {
  status: 'approved' | 'rejected' | 'pending';
  orderId: string;
}

export async function postCheckout(req: Request<{}, CheckoutResponse, CheckoutRequest>, res: Response<CheckoutResponse>) {
  const payment = await createPayment({ orderId: req.body.cartId, amount: 100, currency: "ARS", paymentMethod: req.body.paymentMethod });
  res.json({ orderId: payment.orderId, status: payment.status });
}

export const router = Router();
router.post("/checkout", postCheckout);
