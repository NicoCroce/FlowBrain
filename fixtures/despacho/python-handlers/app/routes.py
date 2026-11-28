from flask import Flask, request

from .handlers import CloseSession, CreateOrder, run

app = Flask(__name__)


@app.post("/orders")
def create_order():
    run(CreateOrder(), request.json)
    return "", 201


@app.delete("/sessions/<id>")
def close_session(id):
    run(CloseSession(), {"id": id})
    return "", 204
