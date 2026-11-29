from app.errores import adaptar, registrar_falla
from app.repositorio import guardar, revertir


def cobrar(monto):
    try:
        return guardar(monto)
    except ValueError as e:
        revertir(monto)
        raise adaptar(e)
    except Exception as e: registrar_falla(e)
    finally:
        print("fin")
