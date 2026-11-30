import { describe, expect, it } from "vitest";
import { analizarUrl } from "../src/index.js";

describe("analizarUrl guarda la URL limpia", () => {
  it("sin usuario:clave en el host ni query string en el texto; la ruta con parámetros no cambia", () => {
    const u = analizarUrl([{ lit: "https://bob:hunter22@API.example.com:8443/v1/users/" }, { din: "id" }, { lit: "/orders?api_key=Zx9Yw8Vu7Ts6&page=2" }]);
    expect(u).toEqual({ base: "literal", host: "api.example.com", ruta: "/v1/users/{param}/orders", texto: "https://API.example.com:8443/v1/users/${id}/orders" });
  });

  it("una base dinámica conserva su variable y la plantilla del query string", () => {
    expect(analizarUrl([{ din: "API_URL" }, { lit: "/items?token=abcdef123456" }])).toEqual({ base: "dinamica", host: null, ruta: "/items", texto: "${API_URL}/items" });
    expect(analizarUrl([{ lit: "/users/" }, { din: "id" }])).toEqual({ base: "relativa", host: null, ruta: "/users/{param}", texto: "/users/${id}" });
  });
});
