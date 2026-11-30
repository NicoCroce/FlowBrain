using Acme.Bookings.Data;
using Acme.Bookings.Domain;
using Microsoft.EntityFrameworkCore;

namespace Acme.Bookings.Application;

public class BookingService
{
    private readonly BookingsDbContext _db;
    private readonly RoomRepository _rooms;
    private readonly OccupancyQueries _occupancy;

    public BookingService(BookingsDbContext db, RoomRepository rooms, OccupancyQueries occupancy)
    {
        _db = db;
        _rooms = rooms;
        _occupancy = occupancy;
    }

    public Task<Booking?> Find(int id) => _db.Bookings.FirstOrDefaultAsync(b => b.Id == id);

    public Task<List<Booking>> ForRoom(int roomId) => _db.Bookings.Where(b => b.RoomId == roomId).ToListAsync();

    public async Task<bool> IsFree(int roomId, DateOnly day) => await _occupancy.HoursBooked(roomId, day) < 8;

    public async Task Cancel(int id)
    {
        var booking = await _db.Bookings.FindAsync(id) ?? throw new KeyNotFoundException($"booking {id}");
        _db.Bookings.Remove(booking);
        await _db.SaveChangesAsync();
        await _rooms.LogChange(booking.RoomId, "booking cancelled");
    }

    // Nadie lo llama: lo usaba un tablero que ya no existe.
    public async Task<int> BusiestRoom(DateOnly day)
    {
        var rows = await _occupancy.DailyOccupancy(day);
        return rows.OrderByDescending(r => r.Hours).First().RoomId;
    }
}
