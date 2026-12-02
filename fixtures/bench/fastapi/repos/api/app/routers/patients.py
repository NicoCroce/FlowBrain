from fastapi import APIRouter, Depends, Request
from pydantic import BaseModel
from sqlalchemy.orm import Session

from app.db import get_session
from app.notifications.provider import get_notifier
from app.repositories.patient_repository import PatientRepository
from app.security import require_user
from app.services.patient_service import PatientService

router = APIRouter(prefix="/patients", tags=["patients"])


class PatientIn(BaseModel):
    name: str
    email: str


def get_patient_service(request: Request, session: Session = Depends(get_session)) -> PatientService:
    return PatientService(PatientRepository(session), get_notifier(), request.app.state.patient_hooks)


@router.post("", status_code=201)
def register_patient(body: PatientIn, service: PatientService = Depends(get_patient_service)):
    patient = service.register(body.name, body.email)
    return {"id": patient.id}


@router.get("/{patient_id}/contact", dependencies=[Depends(require_user)])
def get_contact(patient_id: int, service: PatientService = Depends(get_patient_service)):
    return service.contact(patient_id)
