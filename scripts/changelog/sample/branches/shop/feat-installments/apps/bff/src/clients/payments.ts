import axios from "axios";

const PAYMENT_SVC_URL = "http://payments:3002";

interface PaymentCreated {
  status: 'pending' | 'approved' | 'rejected';
  orderId: string;
}

export async function createPayment(order: { orderId: string; amount: number; currency: string; paymentMethod: string; installments: number }): Promise<PaymentCreated> {
  const res = await axios.post<PaymentCreated>(`${PAYMENT_SVC_URL}/payments`, order);
  return res.data;
}
