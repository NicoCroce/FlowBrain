using Acme.Bookings.Data;

namespace Acme.Bookings.Workers;

public class ReminderWorker : BackgroundService
{
    private readonly IServiceScopeFactory _scopes;
    private readonly Type _senderType;

    public ReminderWorker(IServiceScopeFactory scopes, IConfiguration configuration)
    {
        _scopes = scopes;
        _senderType = Type.GetType(configuration["Reminders:SenderType"]!)!;
    }

    protected override async Task ExecuteAsync(CancellationToken stoppingToken)
    {
        using var timer = new PeriodicTimer(TimeSpan.FromHours(1));
        while (await timer.WaitForNextTickAsync(stoppingToken))
        {
            using var scope = _scopes.CreateScope();
            var occupancy = scope.ServiceProvider.GetRequiredService<OccupancyQueries>();
            // El remitente sale de la configuración: dynamic, no se sabe a qué método llega Remind.
            dynamic sender = scope.ServiceProvider.GetRequiredService(_senderType);
            foreach (var id in await occupancy.StartingSoon(DateOnly.FromDateTime(DateTime.UtcNow)))
            {
                sender.Remind(id);
                await occupancy.MarkReminded(id);
            }
        }
    }
}
