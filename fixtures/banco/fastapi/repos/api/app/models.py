from sqlalchemy import Column, DateTime, ForeignKey, Integer, String

from app.db import Base


class Patient(Base):
    __tablename__ = "patients"

    id = Column(Integer, primary_key=True)
    name = Column(String, nullable=False)
    email = Column(String, unique=True, nullable=False)
    phone = Column(String)


class Appointment(Base):
    __tablename__ = "appointments"

    id = Column(Integer, primary_key=True)
    patient_id = Column(Integer, ForeignKey("patients.id"), nullable=False)
    starts_at = Column(DateTime, nullable=False)
    status = Column(String, nullable=False, default="booked")


class AuditEntry(Base):
    __tablename__ = "audit_log"

    id = Column(Integer, primary_key=True)
    entity_id = Column(Integer, nullable=False)
    action = Column(String, nullable=False)
