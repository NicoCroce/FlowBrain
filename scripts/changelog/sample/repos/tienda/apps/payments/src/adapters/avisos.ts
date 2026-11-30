import nodemailer from "nodemailer";
import type { Transporter } from "nodemailer";

/** Avisa por mail al cliente cuando cambia su pago. */
export class AvisosPorMail {
  private transporter: Transporter;

  constructor() {
    this.transporter = nodemailer.createTransport({
      host: process.env.SMTP_HOST,
      auth: { user: process.env.SMTP_USER, pass: process.env.SMTP_PASS },
    });
  }

  async comprobanteDeReembolso(pagoId: string, monto: number): Promise<void> {
    await this.transporter.sendMail({ subject: `Reembolso del pago ${pagoId}`, text: `Te devolvimos ${monto}.` });
  }
}
