import os
import smtplib
from email.message import EmailMessage


def enviar(para, texto):
    msg = EmailMessage()
    msg["To"] = para
    msg.set_content(texto)
    with smtplib.SMTP(os.environ["SMTP_HOST"]) as servidor:
        servidor.send_message(msg)
