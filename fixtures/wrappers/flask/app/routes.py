from flask import Blueprint, Flask

from .auth import login_required

app = Flask(__name__)
bp = Blueprint("orders", __name__)


@app.before_request
def open_session():
    pass


@bp.before_request
def load_user():
    pass


@bp.route("/orders")
@login_required
def list():
    return []


@app.route("/health")
def health():
    return "ok"
