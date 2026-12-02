import nodemailer from "nodemailer";
import type { Transporter } from "nodemailer";

/** Avisa por mail al cliente cuando cambia su pago. */
export class EmailNotices {
  private transporter: Transporter;

  constructor() {
    this.transporter = nodemailer.createTransport({
      host: process.env.SMTP_HOST,
      auth: { user: process.env.SMTP_USER, pass: process.env.SMTP_PASS },
    });
  }

  async refundReceipt(paymentId: string, amount: number): Promise<void> {
    await this.transporter.sendMail({ subject: `Reembolso del pago ${paymentId}`, text: `Te devolvimos ${amount}.` });
  }
}
