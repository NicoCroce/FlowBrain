import os
from typing import Any

from app.models import Patient
from app.notifications.notifier import Notifier
from app.repositories.patient_repository import PatientRepository


class PatientService:
    def __init__(self, patients: PatientRepository, notifier: Notifier, hooks: Any):
        self.patients = patients
        self.notifier = notifier
        self.hooks = hooks
        self.on_register = os.getenv("PATIENT_HOOK", "registered")

    def register(self, name: str, email: str) -> Patient:
        existing = self.patients.find_by_email(email)
        if existing is not None:
            return existing
        patient = self.patients.create(name, email)
        self.notifier.send(email, "Te damos la bienvenida a la agenda")
        getattr(self.hooks, self.on_register)(patient)
        return patient

    def contact(self, patient_id: int) -> dict:
        row = self.patients.find_contact(patient_id)
        return {"email": row.email, "phone": row.phone}
