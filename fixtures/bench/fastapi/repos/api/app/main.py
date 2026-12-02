import importlib
import os

from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware

from app.routers import appointments, patients

app = FastAPI(title="Agenda de appointments")
app.add_middleware(CORSMiddleware, allow_origins=["*"], allow_methods=["*"])

# Los ganchos del alta de pacientes vienen de un paquete externo que elige cada instalación.
app.state.patient_hooks = importlib.import_module(os.getenv("PATIENT_HOOKS_MODULE", "agenda_hooks"))

app.include_router(patients.router, prefix="/api/v1")
app.include_router(appointments.router, prefix="/api/v1")


@app.get("/health")
def health() -> dict:
    return {"status": "ok"}
