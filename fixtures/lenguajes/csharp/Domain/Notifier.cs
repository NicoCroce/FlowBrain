namespace Sample.Domain;

public interface INotifier
{
    void Notify(User user);
}

public class EmailNotifier : INotifier
{
    public void Notify(User user) { }
}

public class SmsNotifier : INotifier
{
    public void Notify(User user) { }
}

public class NotifierFactory
{
    public INotifier Create() => new EmailNotifier();
}
