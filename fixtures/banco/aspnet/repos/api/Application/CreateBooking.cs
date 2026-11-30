using Acme.Bookings.Data;
using Acme.Bookings.Domain;
using MediatR;
using Microsoft.EntityFrameworkCore;

namespace Acme.Bookings.Application;

public record CreateBookingCommand(int RoomId, DateOnly Day, int Hours) : IRequest<int>;

public class CreateBookingHandler : IRequestHandler<CreateBookingCommand, int>
{
    private readonly BookingsDbContext _db;
    private readonly IPriceCalculator _prices;
    private readonly RoomRepository _rooms;

    public CreateBookingHandler(BookingsDbContext db, IPriceCalculator prices, RoomRepository rooms)
    {
        _db = db;
        _prices = prices;
        _rooms = rooms;
    }

    public async Task<int> Handle(CreateBookingCommand command, CancellationToken cancellationToken)
    {
        var booking = new Booking
        {
            RoomId = command.RoomId,
            Day = command.Day,
            Hours = command.Hours,
            Price = _prices.Quote(command.Hours, command.Day),
        };
        _db.Bookings.Add(booking);
        try
        {
            await _db.SaveChangesAsync(cancellationToken);
        }
        catch (DbUpdateException)
        {
            // Choque con otra reserva de la sala ese día: queda constancia y se rechaza.
            await _rooms.LogChange(command.RoomId, "booking conflict");
            throw new InvalidOperationException("room already booked");
        }
        return booking.Id;
    }
}
