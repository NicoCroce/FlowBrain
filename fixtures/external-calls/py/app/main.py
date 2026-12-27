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
