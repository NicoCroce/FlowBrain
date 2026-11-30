using Microsoft.EntityFrameworkCore;
using Sample.Domain;

namespace Sample.Infrastructure;

public class AppDbContext : DbContext
{
    public DbSet<User> Users { get; set; }
}
