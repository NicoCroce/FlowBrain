from pydantic import BaseModel
from redis import Redis


class Entry(BaseModel):
    key: str


class Cache:
    def __init__(self, client: Redis):
        self.client = client

    def read(self, entry: Entry):
        return self.client.get(entry.key)
