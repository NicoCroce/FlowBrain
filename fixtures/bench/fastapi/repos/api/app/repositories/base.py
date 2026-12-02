from sqlalchemy.orm import Session

from app.models import AuditEntry


class BaseRepository:
    def __init__(self, session: Session):
        self.session = session

    def audit(self, entity_id: int, action: str) -> None:
        self.session.add(AuditEntry(entity_id=entity_id, action=action))
        self.session.commit()

    def save(self, entity) -> None:
        self.session.add(entity)
        self.session.commit()
