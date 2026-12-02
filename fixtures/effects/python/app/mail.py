import os
import smtplib
from email.message import EmailMessage


def send(para, text):
    msg = EmailMessage()
    msg["To"] = para
    msg.set_content(text)
    with smtplib.SMTP(os.environ["SMTP_HOST"]) as server:
        server.send_message(msg)
