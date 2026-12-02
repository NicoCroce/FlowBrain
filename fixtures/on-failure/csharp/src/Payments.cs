public class Payments
{
    private readonly Repository repo;
    private readonly ErrorsAdapter errors;

    public int Charge(int amount)
    {
        try
        {
            return repo.Save(amount);
        }
        catch (InvalidOperationException e) when (e.Message != "}")
        {
            repo.Revert(amount);
            throw errors.Adapt(e);
        }
    }
}
