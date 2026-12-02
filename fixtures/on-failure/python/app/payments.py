from app.errors import adapt, register_failure
from app.repository import save, revert


def charge(amount):
    try:
        return save(amount)
    except ValueError as e:
        revert(amount)
        raise adapt(e)
    except Exception as e: register_failure(e)
    finally:
        print("fin")
