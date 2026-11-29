from flask import Blueprint, Flask

from .auth import login_required

app = Flask(__name__)
bp = Blueprint("pedidos", __name__)


@app.before_request
def abrir_sesion():
    pass


@bp.before_request
def cargar_usuario():
    pass


@bp.route("/pedidos")
@login_required
def listar():
    return []


@app.route("/salud")
def salud():
    return "ok"
