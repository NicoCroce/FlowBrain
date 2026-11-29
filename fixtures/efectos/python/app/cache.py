from pydantic import BaseModel
from redis import Redis


class Entrada(BaseModel):
    clave: str


class Cache:
    def __init__(self, cliente: Redis):
        self.cliente = cliente

    def leer(self, entrada: Entrada):
        return self.cliente.get(entrada.clave)
