import os

import requests


def quote():
    return requests.get("https://quotes.bancoejemplo.com/v1/latest").json()


def user(id):
    # Otro servicio del sistema: no es un efecto externo.
    return requests.get(f"http://users:8000/users/{id}").json()


def notify_por_sms(number):
    requests.post(os.getenv("SMS_GATEWAY_URL"), json={"number": number})
