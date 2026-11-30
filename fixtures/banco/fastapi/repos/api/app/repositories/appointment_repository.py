from datetime import datetime

from sqlalchemy import text

from app.models import Appointment
from app.repositories.base import BaseRepository


class AppointmentRepository(BaseRepository):
    def list_for_patient(self, patient_id: int):
        rows = self.session.execute(
            text("SELECT id, starts_at FROM appointments WHERE patient_id = :patient_id"),
            {"patient_id": patient_id},
        )
        return rows.all()

    def is_taken(self, starts_at: datetime) -> bool:
        taken = (
            self.session.query(Appointment)
            .filter(Appointment.starts_at == starts_at, Appointment.status == "booked")
            .first()
        )
        return taken is not None

    # Redefine el save de la base: además de guardar, refresca el id generado.
    def save(self, appointment: Appointment) -> Appointment:
        self.session.add(appointment)
        self.session.commit()
        self.session.refresh(appointment)
        return appointment

    def cancel(self, appointment_id: int) -> None:
        self.session.query(Appointment).filter(Appointment.id == appointment_id).update({"status": "cancelled"})
        self.session.commit()


class WaitlistRepository:
    def __init__(self, session):
        self.session = session

    def add(self, patient_id: int, starts_at: datetime) -> None:
        self.session.execute(
            text("INSERT INTO waitlist (patient_id, starts_at) VALUES (:patient_id, :starts_at)"),
            {"patient_id": patient_id, "starts_at": starts_at},
        )
        self.session.commit()
