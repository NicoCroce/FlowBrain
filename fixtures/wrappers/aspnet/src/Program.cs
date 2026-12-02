var builder = WebApplication.CreateBuilder(args);
var app = builder.Build();

app.UseHttpsRedirection();
app.UseCors();
app.UseAuthentication();
app.UseAuthorization();
app.UseMiddleware<AuditMiddleware>();

var api = app.MapGroup("/api").RequireAuthorization();
api.MapGet("/orders", () => Results.Ok());
app.MapPost("/payments", () => Results.Ok()).AddEndpointFilter<ValidatePayment>().RequireRateLimiting("fixed");

app.Run();
