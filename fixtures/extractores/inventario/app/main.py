from fastapi import FastAPI
from app.repo import guardar_item

app = FastAPI()


@app.post("/items")
def crear_item(item: dict):
    guardar_item(item)
    return item
