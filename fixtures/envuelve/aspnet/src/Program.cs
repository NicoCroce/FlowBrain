var builder = WebApplication.CreateBuilder(args);
var app = builder.Build();

app.UseHttpsRedirection();
app.UseCors();
app.UseAuthentication();
app.UseAuthorization();
app.UseMiddleware<AuditoriaMiddleware>();

var api = app.MapGroup("/api").RequireAuthorization();
api.MapGet("/pedidos", () => Results.Ok());
app.MapPost("/pagos", () => Results.Ok()).AddEndpointFilter<ValidarPago>().RequireRateLimiting("fijo");

app.Run();
