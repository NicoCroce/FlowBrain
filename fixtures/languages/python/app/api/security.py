def require_admin(token: str):
    if token != "admin":
        raise PermissionError("forbidden")
