using MediatR;
using Microsoft.EntityFrameworkCore;

namespace Example;

public record CreateOrderCommand(string Id) : IRequest;

public record CloseSessionCommand(string Id) : IRequest;

public class CreateOrderHandler : IRequestHandler<CreateOrderCommand>
{
    private readonly AppDb _db;

    public CreateOrderHandler(AppDb db) => _db = db;

    public async Task Handle(CreateOrderCommand request, CancellationToken ct)
    {
        await _db.Database.ExecuteSqlRawAsync("INSERT INTO orders (id) VALUES ({0})", request.Id);
    }
}

public class CloseSessionHandler : IRequestHandler<CloseSessionCommand>
{
    private readonly AppDb _db;

    public CloseSessionHandler(AppDb db) => _db = db;

    public async Task Handle(CloseSessionCommand request, CancellationToken ct)
    {
        await _db.Database.ExecuteSqlRawAsync("DELETE FROM sessions WHERE id = {0}", request.Id);
    }
}
