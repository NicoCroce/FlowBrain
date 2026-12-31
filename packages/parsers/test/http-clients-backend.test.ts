import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { readBase } from "../src/index.js";
import { httpClientCalls } from "../src/http-clients.js";
import { readRepo } from "../src/repo.js";

/** What each language calls over HTTP, with its URL rebuilt from how it is written (dec. 417). */
let dir: string, n = 0;
beforeAll(async () => { dir = await mkdtemp(join(tmpdir(), "flowbrain-http-")); });
afterAll(() => rm(dir, { recursive: true, force: true }));
async function read(file: string, text: string): Promise<string[]> {
  const root = join(dir, String(n++));
  await mkdir(dirname(join(root, file)), { recursive: true });
  await writeFile(join(root, file), text);
  const repo = readRepo(root);
  return httpClientCalls(repo, await readBase(repo)).map((c) => `L${c.line} ${c.method} ${c.url.text} → ${c.url.path}`);
}

describe("HTTP clients of the back-end languages", () => {
  it("Python: requests, httpx with its base, aiohttp, and the constants and variables that name the URL", async () => {
    expect(await read("a.py", `import os
import requests
import httpx
BASE = os.environ["PORTAL_URL"]
client = httpx.Client(base_url=os.getenv("CRM_URL"))
class Repo:
    def __init__(self, base):
        self.session = requests.Session()
    def a(self, id):
        requests.post(f"{BASE}/reset", json={})
        requests.get("%s/users/%s" % (BASE, id))
        url = BASE + "/orders/" + str(id)
        requests.request("PUT", url)
        client.get("/people")
        self.session.delete("{}/x/{}".format(BASE, id))
        requests.get(settings.BILLING_URL + "/invoices")
def logout(session: dict):
    session.get("user")
    print("bye")
`)).toEqual([
      "L10 POST ${env:PORTAL_URL}/reset → /reset", "L11 GET ${env:PORTAL_URL}/users/${id} → /users/{param}", "L13 PUT ${env:PORTAL_URL}/orders/${id} → /orders/{param}",
      "L14 GET ${env:CRM_URL}/people → /people", "L15 DELETE ${env:PORTAL_URL}/x/${id} → /x/{param}", "L16 GET ${settings.BILLING_URL}/invoices → /invoices",
    ]);
    // The names are the project's own if it imports no client.
    expect(await read("b.py", "class S:\n    def run(self, session):\n        session.get('/x')\n        requests.get('/y')\n")).toEqual([]);
  });

  it("Go: net/http, its client and resty; a header or a handler is not a call", async () => {
    expect(await read("a.go", `package a

import (
	"fmt"
	"net/http"
	"os"

	"github.com/go-resty/resty/v2"
)

type Repo struct {
	http  *http.Client
	rest  *resty.Client
	base  string
}

func (r *Repo) A(w http.ResponseWriter, req *http.Request, id string) {
	http.Post(os.Getenv("PORTAL_URL")+"/reset", "application/json", nil)
	url := fmt.Sprintf("%s/users/%s", os.Getenv("PORTAL_URL"), id)
	out, _ := http.NewRequest("DELETE", url, nil)
	r.http.Do(out)
	r.http.Get(r.base + "/health")
	r.rest.R().SetBody(id).Put("/items/1")
	req.Header.Get("X-User")
	http.Error(w, "no", 500)
}
`)).toEqual(["L18 POST ${env:PORTAL_URL}/reset → /reset", "L20 DELETE ${env:PORTAL_URL}/users/${id} → /users/{param}", "L22 GET ${r.base}/health → /health", "L23 PUT ${r.rest}/items/1 → /items/1"]);
  });

  it("Java: RestTemplate, WebClient, java.net.http and a Feign interface", async () => {
    expect(await read("A.java", `package a;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.web.client.RestTemplate;
import org.springframework.web.reactive.function.client.WebClient;
import java.net.http.HttpRequest;
import java.net.URI;
class A {
  private final RestTemplate rest = new RestTemplate();
  private final WebClient web;
  @Value("\${portal.url}")
  private String base;
  void a(String id) {
    rest.postForObject(base + "/reset", id, Void.class);
    rest.exchange(String.format("%s/users/%s", base, id), HttpMethod.DELETE, null, Void.class);
    web.patch().uri("/orders/{id}", id).retrieve();
    HttpRequest r = HttpRequest.newBuilder().uri(URI.create(base + "/x")).PUT(null).build();
  }
}
`)).toEqual(["L13 POST ${env:portal.url}/reset → /reset", "L14 DELETE ${env:portal.url}/users/${id} → /users/{param}", "L15 PATCH ${web}/orders/{id} → /orders/{id}", "L16 PUT ${env:portal.url}/x → /x"]);
    expect(await read("F.java", `package a;
import org.springframework.cloud.openfeign.FeignClient;
import org.springframework.web.bind.annotation.PostMapping;
@FeignClient(name = "portal", url = "\${portal.url}")
interface Portal {
  @PostMapping("/reset")
  void reset(String mail);
}
`)).toEqual([expect.stringMatching(/^L\d POST \$\{env:portal\.url\}\/reset → \/reset$/)]);
  });

  it("Kotlin, C# and Ruby", async () => {
    expect(await read("A.kt", `package a
import io.ktor.client.HttpClient
class A(private val client: HttpClient) {
  val base = System.getenv("PORTAL_URL")
  suspend fun a(id: String) {
    client.post("$base/reset")
    client.get("\${base}/users/$id")
  }
}
`)).toEqual(["L6 POST ${env:PORTAL_URL}/reset → /reset", "L7 GET ${env:PORTAL_URL}/users/${id} → /users/{param}"]);
    expect(await read("A.cs", `namespace A;
public class R {
  private readonly HttpClient _http;
  private readonly IConfiguration _config;
  public async Task A(string id) {
    await _http.PostAsJsonAsync($"{_config["Portal:Url"]}/reset", id);
    await _http.GetFromJsonAsync<User>($"users/{id}");
    await _http.SendAsync(new HttpRequestMessage(HttpMethod.Delete, "/users/1"));
    var c = _factory.CreateClient("portal");
    await c.PutAsync("/x", null);
  }
}
`)).toEqual(["L6 POST ${env:Portal:Url}/reset → /reset", "L7 GET ${_http}/users/${id} → /users/{param}", "L8 DELETE ${_http}/users/1 → /users/1", "L10 PUT ${c}/x → /x"]);
    expect(await read("a.rb", `class A
  BASE = ENV.fetch("PORTAL_URL")
  def initialize
    @conn = Faraday.new(url: ENV["CRM_URL"])
  end
  def a(id)
    Faraday.post("#{BASE}/reset", {})
    @conn.get("/people/#{id}")
    HTTParty.delete(BASE + "/x")
    Net::HTTP.get(URI("#{BASE}/y"))
    params.delete(:id)
  end
end
`)).toEqual(["L7 POST ${env:PORTAL_URL}/reset → /reset", "L8 GET ${env:CRM_URL}/people/${id} → /people/{param}", "L9 DELETE ${env:PORTAL_URL}/x → /x", "L10 GET ${env:PORTAL_URL}/y → /y"]);
  });

  it("a URL that cannot be read is said, and a name that names itself does not hang", async () => {
    expect(await read("a.py", "import requests\ndef call(url):\n    requests.get(url)\ndef b():\n    u = v\n    v = u\n    requests.get(u)\n")).toEqual(["L3 GET ${url} → null", expect.stringMatching(/^L7 GET /)]);
  });
});
