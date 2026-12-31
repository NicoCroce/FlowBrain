using Microsoft.AspNetCore.Mvc;

namespace Shop;

[ApiController]
[Route("auth")]
public class AuthController : ControllerBase
{
    private readonly AuthService _service;

    public AuthController(AuthService service) { _service = service; }

    [HttpPost("restore")]
    public async Task<IActionResult> Restore(string mail)
    {
        await _service.RestorePassword(mail);
        return Ok();
    }

    [HttpPost("logout")]
    public IActionResult Logout()
    {
        Response.Cookies.Delete("auth_token");
        return Ok("bye");
    }

    [HttpGet("version")]
    public IActionResult Version()
    {
        return Ok(Environment.GetEnvironmentVariable("APP_VERSION"));
    }

    [HttpGet("metric")]
    public IActionResult Metric()
    {
        return Ok(Metrics.Count());
    }
}
