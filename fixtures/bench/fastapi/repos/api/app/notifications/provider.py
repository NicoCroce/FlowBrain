from app.notifications.notifier import EmailNotifier, Notifier


def get_notifier() -> Notifier:
    # Hoy se avisa solo por mail; SmsNotifier queda para cuando haya proveedor de SMS.
    return EmailNotifier(sender="appointments@example.com")
