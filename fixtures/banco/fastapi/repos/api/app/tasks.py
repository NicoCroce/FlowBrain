import os

from celery import Celery

from app.db import SessionLocal
from app.notifications.provider import get_notifier
from app.repositories.patient_repository import PatientRepository

celery_app = Celery("agenda", broker=os.getenv("BROKER_URL", "redis://localhost:6379/0"))


@celery_app.task(queue="reminders")
def send_reminder(patient_id: int) -> None:
    with SessionLocal() as session:
        contact = PatientRepository(session).find_contact(patient_id)
    get_notifier().send(contact.email, "Recordá tu turno de mañana")
