from sqlalchemy import text

from app.models import Patient
from app.repositories.base import BaseRepository


class PatientRepository(BaseRepository):
    def find_by_email(self, email: str) -> Patient | None:
        return self.session.query(Patient).filter(Patient.email == email).first()

    def find_contact(self, patient_id: int):
        return self.session.execute(
            text("SELECT email, phone FROM patients WHERE id = :patient_id"),
            {"patient_id": patient_id},
        ).first()

    def create(self, name: str, email: str) -> Patient:
        patient = Patient(name=name, email=email)
        self.session.add(patient)
        self.session.commit()
        return patient
