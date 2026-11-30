from sqlalchemy.orm import Session

from app.repositories.patient_repository import PatientRepository


# Exportación vieja de contactos: ya no la importa nadie.
def export_contacts(session: Session, patient_ids: list[int]) -> str:
    repo = PatientRepository(session)
    lines = []
    for patient_id in patient_ids:
        contact = repo.find_contact(patient_id)
        lines.append(f"{contact.email};{contact.phone}")
    return "\n".join(lines)
