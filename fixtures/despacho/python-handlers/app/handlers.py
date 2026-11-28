from typing import Protocol

from .db import db


class Handler(Protocol):
    def handle(self, payload: dict) -> None: ...


class CreateOrder:
    def handle(self, payload: dict) -> None:
        db.execute("INSERT INTO orders (id) VALUES (:id)", payload)


class CloseSession:
    def handle(self, payload: dict) -> None:
        db.execute("DELETE FROM sessions WHERE id = :id", payload)


def run(handler: Handler, payload: dict) -> None:
    try:
        handler.handle(payload)
    except Exception as e:
        raise RuntimeError(str(e)) from e
