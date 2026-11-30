using Acme.Bookings.Domain;
using Microsoft.EntityFrameworkCore;

namespace Acme.Bookings.Data;

public class BookingsDbContext : DbContext
{
    public BookingsDbContext(DbContextOptions<BookingsDbContext> options) : base(options)
    {
    }

    public DbSet<Booking> Bookings => Set<Booking>();

    public DbSet<Room> Rooms => Set<Room>();

    protected override void OnModelCreating(ModelBuilder modelBuilder)
    {
        modelBuilder.Entity<Room>(room =>
        {
            room.ToTable("rooms");
            room.Property(r => r.Id).HasColumnName("id");
            room.Property(r => r.Name).HasColumnName("name");
            room.Property(r => r.Active).HasColumnName("active");
        });
    }
}
