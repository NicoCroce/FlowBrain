using Microsoft.EntityFrameworkCore;

namespace Acme.Bookings.Data;

public abstract class RepositoryBase
{
    protected readonly BookingsDbContext Db;

    protected RepositoryBase(BookingsDbContext db)
    {
        Db = db;
    }

    // Se hereda tal cual: deja constancia de cada cambio.
    public Task<int> LogChange(int entityId, string change) =>
        Db.Database.ExecuteSqlRawAsync("INSERT INTO change_log (entity_id, change) VALUES ({0}, {1})", entityId, change);

    // Por defecto solo archiva el historial; cada repositorio lo redefine.
    public virtual Task<int> Archive(int id) =>
        Db.Database.ExecuteSqlRawAsync("UPDATE change_log SET archived = TRUE WHERE entity_id = {0}", id);
}
