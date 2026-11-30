namespace Acme.Bookings.Application;

public interface IPriceCalculator
{
    decimal Quote(int hours, DateOnly day);
}
