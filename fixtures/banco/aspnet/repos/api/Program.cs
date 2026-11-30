using Acme.Bookings.Application;
using Acme.Bookings.Data;
using Acme.Bookings.Workers;
using Microsoft.EntityFrameworkCore;

var builder = WebApplication.CreateBuilder(args);

builder.Services.AddControllers();
builder.Services.AddAuthentication().AddJwtBearer();
builder.Services.AddAuthorization();
builder.Services.AddDbContext<BookingsDbContext>(o => o.UseNpgsql(builder.Configuration.GetConnectionString("Bookings")));
builder.Services.AddMediatR(cfg => cfg.RegisterServicesFromAssemblyContaining<Program>());
builder.Services.AddScoped<IPriceCalculator, StandardPriceCalculator>();
builder.Services.AddScoped<BookingService>();
builder.Services.AddScoped<RoomRepository>();
builder.Services.AddScoped<OccupancyQueries>();
builder.Services.AddHostedService<ReminderWorker>();

var app = builder.Build();

app.MapControllers();

app.MapGet("/health", () => Results.Ok(new { ok = true }));

var g = app.MapGroup("/api/reports");
g.RequireAuthorization();

g.MapGet("/", async (OccupancyQueries occupancy) =>
{
    var today = DateOnly.FromDateTime(DateTime.UtcNow);
    return Results.Ok(await occupancy.DailyOccupancy(today));
});

g.MapGet("/rooms/{roomId}", async (int roomId, BookingService bookings) =>
    Results.Ok(await bookings.ForRoom(roomId)));

app.Run();
