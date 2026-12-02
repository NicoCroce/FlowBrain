using System.ComponentModel.DataAnnotations.Schema;

namespace Acme.Bookings.Domain;

[Table("bookings")]
public class Booking
{
    [Column("id")]
    public int Id { get; set; }

    [Column("room_id")]
    public int RoomId { get; set; }

    [Column("day")]
    public DateOnly Day { get; set; }

    [Column("hours")]
    public int Hours { get; set; }

    [Column("price")]
    public decimal Price { get; set; }

    [Column("reminded")]
    public bool Reminded { get; set; }
}
