from abc import ABC, abstractmethod


class Notifier(ABC):
    @abstractmethod
    def send(self, to: str, message: str) -> None: ...


class EmailNotifier(Notifier):
    def __init__(self, sender: str):
        self.sender = sender

    def send(self, to: str, message: str) -> None:
        print(f"mail de {self.sender} a {to}: {message}")


class SmsNotifier(Notifier):
    def send(self, to: str, message: str) -> None:
        print(f"sms a {to}: {message}")
