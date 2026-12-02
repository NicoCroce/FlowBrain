from fastapi import APIRouter, Depends, FastAPI
from fastapi.middleware.cors import CORSMiddleware

from .auth import get_current_user, require_admin, verify_api_key

app = FastAPI()
app.add_middleware(CORSMiddleware, allow_origins=["*"])

router = APIRouter(dependencies=[Depends(verify_api_key)])


@app.middleware("http")
async def log_requests(request, call_next):
    return await call_next(request)


@router.get("/orders")
def list(user=Depends(get_current_user)):
    return []


@router.delete("/orders/{id}", dependencies=[Depends(require_admin)])
def delete(id: int):
    return id


@app.get("/health")
def health():
    return "ok"
