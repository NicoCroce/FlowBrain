using Acme.Bookings.Domain;
using Microsoft.EntityFrameworkCore;

namespace Acme.Bookings.Data;

public class RoomRepository : RepositoryBase
{
    public RoomRepository(BookingsDbContext db) : base(db)
    {
    }

    public Task<List<Room>> ListActive() => Db.Rooms.Where(r => r.Active).ToListAsync();

    public async Task Rename(int id, string name)
    {
        var room = await Db.Rooms.FindAsync(id) ?? throw new KeyNotFoundException($"room {id}");
        room.Name = name;
        await Db.SaveChangesAsync();
    }

    // Redefine el Archive de la base: da de baja la sala, no toca change_log.
    public override Task<int> Archive(int id) =>
        Db.Database.ExecuteSqlRawAsync("UPDATE rooms SET active = FALSE WHERE id = {0}", id);
}
