using Acme.Bookings.Application;
using MediatR;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;

namespace Acme.Bookings.Controllers;

[ApiController]
[Route("api/[controller]")]
[Authorize]
public class BookingsController : ControllerBase
{
    private readonly IMediator _mediator;
    private readonly BookingService _bookings;

    public BookingsController(IMediator mediator, BookingService bookings)
    {
        _mediator = mediator;
        _bookings = bookings;
    }

    [HttpGet("{id}")]
    public async Task<IActionResult> Get(int id)
    {
        var booking = await _bookings.Find(id);
        return booking is null ? NotFound() : Ok(booking);
    }

    [HttpPost]
    public async Task<IActionResult> Create([FromBody] CreateBookingRequest request)
    {
        var id = await _mediator.Send(new CreateBookingCommand(request.RoomId, request.Day, request.Hours));
        return CreatedAtAction(nameof(Get), new { id }, null);
    }

    [HttpDelete("{id}")]
    public async Task<IActionResult> Cancel(int id)
    {
        await _bookings.Cancel(id);
        return NoContent();
    }

    [HttpGet("availability")]
    [AllowAnonymous]
    public async Task<IActionResult> Availability([FromQuery] int roomId, [FromQuery] DateOnly day)
    {
        return Ok(await _bookings.IsFree(roomId, day));
    }
}

public record CreateBookingRequest(int RoomId, DateOnly Day, int Hours);
