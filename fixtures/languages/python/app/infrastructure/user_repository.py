from app.domain.models import User
from app.infrastructure.db import session


class UserRepository:
    def find(self, user_id):
        return session.query(User).get(user_id)

    def find_by_email(self, email):
        return session.query(User).filter(User.email == email).first()

    def save(self, email):
        user = User(email=email)
        session.add(user)
        return user
