import os
import requests

BASE = os.environ["PORTAL_BASE_URL"]

class AuthRepository:
    def restore_password(self, mail: str) -> None:
        requests.post(f"{BASE}/user/reset", json={"email": mail})
