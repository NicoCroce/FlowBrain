from typing import Protocol


class Notifier(Protocol):
    def notify(self, user): ...


class EmailNotifier(Notifier):
    def notify(self, user):
        return user


class SmsNotifier(Notifier):
    def notify(self, user):
        return user


class LocalCache:
    def invalidate(self, key):
        return key
