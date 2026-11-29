using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;

[ApiController]
[Route("reportes")]
[Authorize]
public class ReportesController : ControllerBase
{
    [HttpGet]
    [AllowAnonymous]
    public IActionResult Publicos() => Ok();

    [HttpPost]
    [ServiceFilter(typeof(AuditoriaFilter))]
    public IActionResult Crear() => Ok();
}
