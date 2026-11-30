namespace Sample.Application;

public record CreateUserCommand(string Email);

public class CreateUserHandler
{
    public void Handle(CreateUserCommand command)
    {
        Console.WriteLine(command.Email);
    }
}

public class CommandBus(CreateUserHandler handler)
{
    public void Dispatch(CreateUserCommand command)
    {
        handler.Handle(command);
    }
}
