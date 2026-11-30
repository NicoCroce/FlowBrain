from datetime import datetime

from fastapi import APIRouter, Depends
from pydantic import BaseModel
from sqlalchemy.orm import Session

from app.db import get_session
from app.repositories.appointment_repository import AppointmentRepository, WaitlistRepository
from app.security import require_user
from app.services.appointment_service import AppointmentService

router = APIRouter(prefix="/appointments", tags=["appointments"], dependencies=[Depends(require_user)])


class BookingIn(BaseModel):
    patient_id: int
    starts_at: datetime


def get_appointment_service(session: Session = Depends(get_session)) -> AppointmentService:
    return AppointmentService(AppointmentRepository(session), WaitlistRepository(session))


@router.get("")
def list_appointments(patient_id: int, service: AppointmentService = Depends(get_appointment_service)):
    return service.history(patient_id)


@router.post("", status_code=201)
def book_appointment(body: BookingIn, service: AppointmentService = Depends(get_appointment_service)):
    return service.book(body.patient_id, body.starts_at)


@router.delete("/{appointment_id}", status_code=204)
def cancel_appointment(appointment_id: int, service: AppointmentService = Depends(get_appointment_service)):
    service.cancel(appointment_id)
