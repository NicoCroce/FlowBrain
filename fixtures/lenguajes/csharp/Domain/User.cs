namespace Sample.Domain;

public class User
{
    public User(string email)
    {
        Email = email;
    }

    public int Id { get; set; }
    public string Email { get; set; }
}
