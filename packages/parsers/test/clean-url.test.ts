import { describe, expect, it } from "vitest";
import { analyzeUrl } from "../src/index.js";

describe("parseUrl stores the clean URL", () => {
  it("no user:password in the host or query string in the text; the route with parameters does not change", () => {
    const u = analyzeUrl([{ lit: "https://bob:hunter22@API.example.com:8443/v1/users/" }, { din: "id" }, { lit: "/orders?api_key=Zx9Yw8Vu7Ts6&page=2" }]);
    expect(u).toEqual({ base: "literal", host: "api.example.com", path: "/v1/users/{param}/orders", text: "https://API.example.com:8443/v1/users/${id}/orders" });
  });

  it("a dynamic base keeps its variable and the query string template", () => {
    expect(analyzeUrl([{ din: "API_URL" }, { lit: "/items?token=abcdef123456" }])).toEqual({ base: "dynamic", host: null, path: "/items", text: "${API_URL}/items" });
    expect(analyzeUrl([{ lit: "/users/" }, { din: "id" }])).toEqual({ base: "relative", host: null, path: "/users/{param}", text: "/users/${id}" });
  });
});
