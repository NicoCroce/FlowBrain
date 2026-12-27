import os
import metrics
from fastapi import FastAPI
from app.service import AuthService
app = FastAPI()
service = AuthService()

@app.post("/auth/restore")
def restore(mail: str):
    service.restore_password(mail)
    return {"ok": True}

@app.post("/auth/logout")
def logout():
    return {"message": "bye"}

@app.get("/auth/version")
def version():
    return {"version": os.environ.get("APP_VERSION")}

@app.get("/auth/metric")
def metric():
    return {"total": metrics.count()}
