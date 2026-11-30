from fastapi import APIRouter, Depends
from app.application.user_service import UserService
from app.api.security import require_admin

router = APIRouter(prefix="/users")


def get_service() -> UserService:
    return UserService.build()


@router.get("/{user_id}")
def get_user(user_id: int, svc: UserService = Depends(get_service)):
    return svc.get(user_id)


@router.post("", dependencies=[Depends(require_admin)])
def create_user(email: str, svc: UserService = Depends(get_service)):
    return svc.create(email)
