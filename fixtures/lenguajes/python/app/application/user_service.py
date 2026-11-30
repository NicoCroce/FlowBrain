from app.infrastructure.user_repository import UserRepository
from app.infrastructure.adapters.execute_use_case import execute_use_case
from app.domain.notifier import Notifier
from app.application.bus import Bus
from app.application.commands import CreateUserCommand


class UserService:
    repo: UserRepository

    def __init__(self, notifier: Notifier, bus: Bus):
        self.repo = UserRepository()
        self.notifier = notifier
        self.bus = bus

    @staticmethod
    def build():
        return UserService(None, Bus())

    def get(self, user_id):
        return execute_use_case(lambda: self.repo.find(user_id))

    def create(self, email):
        try:
            existing = self.repo.find_by_email(email)
        except LookupError:
            existing = self.repo.save(email)
        self.notifier.notify(existing)
        self.bus.dispatch(CreateUserCommand(email))
        cache.invalidate(email)
        return existing
