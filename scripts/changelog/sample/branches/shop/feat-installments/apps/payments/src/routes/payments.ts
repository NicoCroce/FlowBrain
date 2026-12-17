import { Router, type Request, type Response } from "express";
import { PrismaClient } from "@prisma/client";
import { charge } from "../clients/gateway.js";

const prisma = new PrismaClient();

/**
 * Cobra el pedido en la pasarela y lo registra como pendiente.
 * La confirmación final llega por webhook.
 */

export async function postPayment(req: Request<{}, Payment, CreatePaymentRequest>, res: Response<Payment>) {
  const { orderId, amount, currency, paymentMethod, installments } = req.body;
  const each = Math.round(amount / installments);
  const chargeResult = await charge({ amount: each, currency, token: paymentMethod });
  if (!chargeResult.ok) {
    res.status(402).end();
    return;
  }

  // Se guarda como pendiente: la pasarela confirma por webhook.
  const payment = await prisma.payment.create({ data: { orderId, amount, currency, status: "pending" } });
  res.json(payment);
}

export const router = Router();
router.post("/payments", postPayment);

export interface CreatePaymentRequest {
  paymentMethod: string;
  currency: string;
  amount: number;
  installments: number;
  orderId: string;
}

export interface Payment {
  status: 'pending' | 'approved' | 'rejected';
  id: string;
  currency: string;
  amount: number;
  orderId: string;
}
