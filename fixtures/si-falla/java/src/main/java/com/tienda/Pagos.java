package com.tienda;

public class Pagos {
    private final Repositorio repo;
    private final AdaptadorDeErrores errores;

    public Pagos(Repositorio repo, AdaptadorDeErrores errores) {
        this.repo = repo;
        this.errores = errores;
    }

    public int cobrar(int monto) {
        try {
            return repo.guardar(monto);
        } catch (IllegalStateException e) {
            repo.revertir(monto);
            throw errores.adaptar(e);
        } catch (RuntimeException e) { errores.registrar(e); throw e; }
        finally {
            repo.cerrar();
        }
    }
}
