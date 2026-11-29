public class Pagos
{
    private readonly Repositorio repo;
    private readonly AdaptadorDeErrores errores;

    public int Cobrar(int monto)
    {
        try
        {
            return repo.Guardar(monto);
        }
        catch (InvalidOperationException e) when (e.Message != "}")
        {
            repo.Revertir(monto);
            throw errores.Adaptar(e);
        }
    }
}
