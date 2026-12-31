namespace Shop;

public class AuthService
{
    private readonly AuthRepository _repository;

    public AuthService(AuthRepository repository) { _repository = repository; }

    public Task RestorePassword(string mail) => _repository.RestorePassword(mail);
}
