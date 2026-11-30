from fastapi import HTTPException


def get_current_user():
    raise HTTPException(status_code=401)


def require_admin():
    return None


def verify_api_key():
    return None
