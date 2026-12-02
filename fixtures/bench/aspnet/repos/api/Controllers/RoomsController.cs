using Acme.Bookings.Data;
using Microsoft.AspNetCore.Mvc;

namespace Acme.Bookings.Controllers;

[ApiController]
[Route("api/[controller]")]
public class RoomsController : ControllerBase
{
    private readonly RoomRepository _rooms;

    public RoomsController(RoomRepository rooms)
    {
        _rooms = rooms;
    }

    [HttpGet]
    public async Task<IActionResult> List() => Ok(await _rooms.ListActive());

    [HttpPut("{id}")]
    public async Task<IActionResult> Rename(int id, [FromBody] RenameRoomRequest request)
    {
        await _rooms.Rename(id, request.Name);
        return NoContent();
    }

    [HttpDelete("{id}")]
    public async Task<IActionResult> Archive(int id)
    {
        await _rooms.Archive(id);
        await _rooms.LogChange(id, "archived");
        return NoContent();
    }
}

public record RenameRoomRequest(string Name);
