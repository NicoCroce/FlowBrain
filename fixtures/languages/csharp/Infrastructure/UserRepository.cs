using System.Linq;
using Sample.Domain;

namespace Sample.Infrastructure;

public interface IUserRepository
{
    User FindById(int id);
    User FindByEmail(string email);
    User Save(User user);
}

public class UserRepository : IUserRepository
{
    private readonly AppDbContext _db;

    public UserRepository(AppDbContext db)
    {
        _db = db;
    }

    public User FindById(int id) => _db.Users.Find(id);

    public User FindByEmail(string email)
    {
        return _db.Users.FirstOrDefault(u => u.Email == email);
    }

    public User Save(User user)
    {
        _db.Users.Add(user);
        _db.SaveChanges();
        return user;
    }
}
