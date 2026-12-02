from fastapi import FastAPI
from app.repo import save_item

app = FastAPI()


@app.post("/items")
def create_item(item: dict):
    save_item(item)
    return item
