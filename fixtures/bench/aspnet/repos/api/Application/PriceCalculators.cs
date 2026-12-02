namespace Acme.Bookings.Application;

public class StandardPriceCalculator : IPriceCalculator
{
    public decimal Quote(int hours, DateOnly day) => hours * 20m;
}

public class WeekendPriceCalculator : IPriceCalculator
{
    public decimal Quote(int hours, DateOnly day) =>
        day.DayOfWeek is DayOfWeek.Saturday or DayOfWeek.Sunday ? hours * 35m : hours * 20m;
}
