using System;
using System.Threading;
using System.Threading.Tasks;
using Microsoft.Extensions.Hosting;
using Sample.Domain;
using Clock = System.DateTime;

namespace Sample.Workers;

[AttributeUsage(AttributeTargets.Class)]
public class QueueListenerAttribute : Attribute
{
    public QueueListenerAttribute(string queue)
    {
        Queue = queue;
    }

    public string Queue { get; }
}

[QueueListener("emails")]
public class EmailWorker : BackgroundService
{
    private readonly EmailNotifier _notifier = new EmailNotifier();

    protected override Task ExecuteAsync(CancellationToken stoppingToken)
    {
        Console.WriteLine(@"worker ""emails"" started");
        var sms = new SmsNotifier();
        sms.Notify(new User("ops@example.com"));
        _notifier.Notify(new User($"user-{Clock.Now}@example.com"));
        return Task.CompletedTask;
    }
}
