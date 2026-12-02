import nodemailer from "nodemailer";
import type { Transporter } from "nodemailer";
import { smtp } from "./config/smtp";

export class MailService {
  private transporter: Transporter;

  constructor() {
    const c = smtp();
    this.transporter = nodemailer.createTransport({ host: c.host, auth: { user: c.user, pass: c.pass } });
  }

  async notify(para: string, text: string): Promise<string> {
    const info = await this.transporter.sendMail({ to: para, text: text });
    return info.messageId;
  }
}
