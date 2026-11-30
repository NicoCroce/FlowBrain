from celery import shared_task
from app.domain.notifier import EmailNotifier


@shared_task(queue="emails")
def send_welcome(user):
    notifier = EmailNotifier()
    notifier.notify(user)
