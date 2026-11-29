import os

import requests


def cotizar():
    return requests.get("https://cotizaciones.bancoejemplo.com/v1/latest").json()


def usuario(id):
    # Otro servicio del sistema: no es un efecto externo.
    return requests.get(f"http://usuarios:8000/usuarios/{id}").json()


def avisar_por_sms(numero):
    requests.post(os.getenv("SMS_GATEWAY_URL"), json={"numero": numero})
