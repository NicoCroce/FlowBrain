from datetime import datetime

from app.models import Appointment
from app.repositories.appointment_repository import AppointmentRepository, WaitlistRepository
from app.tasks import send_reminder


class SlotTakenError(Exception):
    pass


class AppointmentService:
    def __init__(self, appointments: AppointmentRepository, waitlist: WaitlistRepository):
        self.appointments = appointments
        self.waitlist = waitlist

    def history(self, patient_id: int) -> list[dict]:
        rows = self.appointments.list_for_patient(patient_id)
        return [{"id": r.id, "starts_at": r.starts_at.isoformat()} for r in rows]

    def book(self, patient_id: int, starts_at: datetime) -> dict:
        try:
            if self.appointments.is_taken(starts_at):
                raise SlotTakenError(starts_at.isoformat())
            appointment = self.appointments.save(Appointment(patient_id=patient_id, starts_at=starts_at))
        except SlotTakenError:
            # Horario ocupado: el paciente queda en lista de espera para ese horario.
            self.waitlist.add(patient_id, starts_at)
            return {"status": "waitlisted"}
        send_reminder.delay(patient_id)
        return {"status": "booked", "id": appointment.id}

    def cancel(self, appointment_id: int) -> None:
        self.appointments.cancel(appointment_id)
        self.appointments.audit(appointment_id, "cancelled")
