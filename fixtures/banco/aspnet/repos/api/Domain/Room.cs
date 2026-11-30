namespace Acme.Bookings.Domain;

public class Room
{
    public int Id { get; set; }

    public string Name { get; set; } = "";

    public bool Active { get; set; } = true;
}
