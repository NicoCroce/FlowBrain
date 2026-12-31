from app.repository import AuthRepository

class AuthService:
    def __init__(self):
        self.repo = AuthRepository()

    def restore_password(self, mail: str) -> None:
        self.repo.restore_password(mail)
