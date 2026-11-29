from fastapi import APIRouter, Depends, FastAPI
from fastapi.middleware.cors import CORSMiddleware

from .auth import get_current_user, require_admin, verify_api_key

app = FastAPI()
app.add_middleware(CORSMiddleware, allow_origins=["*"])

router = APIRouter(dependencies=[Depends(verify_api_key)])


@app.middleware("http")
async def log_requests(request, call_next):
    return await call_next(request)


@router.get("/pedidos")
def listar(user=Depends(get_current_user)):
    return []


@router.delete("/pedidos/{id}", dependencies=[Depends(require_admin)])
def borrar(id: int):
    return id


@app.get("/salud")
def salud():
    return "ok"
