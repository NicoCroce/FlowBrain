using MediatR;
using Microsoft.AspNetCore.Mvc;

namespace Example;

[ApiController]
public class OrdersController : ControllerBase
{
    private readonly IMediator _mediator;

    public OrdersController(IMediator mediator) => _mediator = mediator;

    [HttpPost("orders")]
    public async Task<IActionResult> Create(string id)
    {
        await _mediator.Send(new CreateOrderCommand(id));
        return Ok();
    }

    [HttpDelete("sessions/{id}")]
    public async Task<IActionResult> Close(string id)
    {
        await _mediator.Send(new CloseSessionCommand(id));
        return NoContent();
    }
}
