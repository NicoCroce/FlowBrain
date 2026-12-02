using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;

[ApiController]
[Route("reports")]
[Authorize]
public class ReportsController : ControllerBase
{
    [HttpGet]
    [AllowAnonymous]
    public IActionResult Public() => Ok();

    [HttpPost]
    [ServiceFilter(typeof(AuditFilter))]
    public IActionResult Create() => Ok();
}
