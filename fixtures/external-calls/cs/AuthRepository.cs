using System.Net.Http.Json;

namespace Shop;

public class AuthRepository
{
    private readonly HttpClient _http;
    private readonly IConfiguration _config;

    public AuthRepository(HttpClient http, IConfiguration config) { _http = http; _config = config; }

    public async Task RestorePassword(string mail)
    {
        await _http.PostAsJsonAsync($"{_config["Portal:BaseUrl"]}/user/reset", new { email = mail });
    }
}
