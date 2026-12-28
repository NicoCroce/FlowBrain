import { mkdtempSync, mkdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { describe, expect, it } from "vitest";
import { testCases, plainName } from "../src/test-cases.js";
import { addTestCases } from "../src/indexing.js";
import { readRepo } from "../src/repo.js";
import type { Extraction } from "../src/types.js";

const names = (text: string) => testCases(text).map((c) => (c.group ? `${c.group} › ` : "") + c.name);

describe("test cases, by the text", () => {
  it("calls with the name as text, with their groups (Jest, Vitest, Mocha, Pest, Dart)", () => {
    const cases = testCases(
      [
        'describe("Carrito", () => {',
        '  it("suma un producto", () => {});',
        "  describe('con cupón', () => {",
        "    test.each([[1], [2]])('aplica el descuento %i', () => {});",
        "    it.skip(`no acepta un cupón vencido`, () => {});",
        "  });",
        '  it("se vacía al pagar", () => {});',
        "});",
        'test("fuera de todo grupo", () => {});',
      ].join("\n"),
    );
    expect(cases).toEqual([
      { name: "suma un producto", line: 2, group: "Carrito" },
      { name: "aplica el descuento %i", line: 4, group: "Carrito › con cupón" },
      { name: "no acepta un cupón vencido", line: 5, group: "Carrito › con cupón" },
      { name: "se vacía al pagar", line: 7, group: "Carrito" },
      { name: "fuera de todo grupo", line: 9 },
    ]);
  });

  it("without parentheses (RSpec, ExUnit) and with the name in a variable", () => {
    expect(names('describe "Pedido" do\n  it "calcula el total" do\n  end\nend')).toEqual(["Pedido › calcula el total"]);
    expect(names('  test "rechaza un pago duplicado" do\n  end')).toEqual(["rechaza un pago duplicado"]);
    expect(names("for (const [name, fn] of casos) {\n  it(name, async () => {});\n}")).toEqual(["(several cases built at run time, by `name`)"]);
  });

  it("the name further down: after a table of cases, or on the line below", () => {
    const cases = testCases(
      [
        "describe('Ingreso', () => {",
        "  it.each([",
        "    ['/panel', 'tiene (un) panel', [{ id: 1 }]],",
        "    // it('comentado', () => {})",
        "    ['/elegir', \"it's admin\", [{ id: 1 }, { id: 2 }]],",
        "  ])('entra a %s cuando %s', async (ruta) => {});",
        "  it.each([false, true])(",
        "    'marca cada casilla (celular: %s)',",
        "    (celular) => {},",
        "  );",
        "  it.each<Caso>([",
        "    { a: 1 },",
        "  ])(\"suma $a\", () => {});",
        "  it.each`",
        "    a    | b",
        "    ${1} | ${2}",
        "  `('compara $a con $b', () => {});",
        "  it(",
        "    'un nombre largo que no entra en la línea',",
        "    () => {},",
        "  );",
        "  describe.each([",
        "    ['x'],",
        "  ])('con %s', () => {",
        "    it.skipIf(ci)('no corre en el servidor', () => {});",
        "  });",
        "  it.each([",
        "    1,",
        "  ])(nombre, () => {});",
        "});",
      ].join("\n"),
    );
    expect(cases).toEqual([
      { name: "entra a %s cuando %s", line: 2, group: "Ingreso" },
      { name: "marca cada casilla (celular: %s)", line: 7, group: "Ingreso" },
      { name: "suma $a", line: 11, group: "Ingreso" },
      { name: "compara $a con $b", line: 14, group: "Ingreso" },
      { name: "un nombre largo que no entra en la línea", line: 18, group: "Ingreso" },
      { name: "no corre en el servidor", line: 25, group: "Ingreso › con %s" },
      { name: "(several cases built at run time, by `nombre`)", line: 27, group: "Ingreso" },
    ]);
    // A table that never closes (a piece of a file) gives nothing, and does not break what follows.
    expect(names("it.each([\n  [1,\nit('sigue', () => {});")).toEqual(["sigue"]);
  });

  it("functions called test… (PHPUnit, pytest, Go, XCTest)", () => {
    expect(names("class PagoTest extends TestCase {\n  public function testRechazaTarjetaVencida(): void {}\n  private function armar() {}\n}")).toEqual(["rechaza tarjeta vencida"]);
    expect(names("def test_calcula_el_total():\n    pass\n\nasync def test_sin_stock(cliente):\n    pass\n\ndef ayuda():\n    pass")).toEqual(["calcula el total", "sin stock"]);
    expect(names("func TestCreaElPedido(t *testing.T) {}\nfunc ayuda() {}")).toEqual(["crea el pedido"]);
    expect(names("  func testGuardaElBorrador() throws {}")).toEqual(["guarda el borrador"]);
  });

  it("a mark before the function (JUnit, PHPUnit, Rust, xUnit, NUnit)", () => {
    expect(names("class PagoTest {\n  @Test\n  @DisplayName(\"x\")\n  void rechazaTarjetaVencida() {}\n  void ayuda() {}\n}")).toEqual(["rechaza tarjeta vencida"]);
    expect(names("  @Test\n  fun `rechaza una tarjeta vencida`() {}")).toEqual(["rechaza una tarjeta vencida"]);
    expect(names("  #[Test]\n  public function rechaza_tarjeta_vencida(): void {}")).toEqual(["rechaza tarjeta vencida"]);
    expect(names("    /** @test */\n    public function it_cobra(): void {}")).toEqual(["it cobra"]);
    expect(names("#[test]\nfn suma_dos_numeros() {}\nfn ayuda() {}")).toEqual(["suma dos numeros"]);
    expect(names("    [Fact]\n    public async Task RechazaTarjetaVencida() {}")).toEqual(["rechaza tarjeta vencida"]);
  });

  it("function names to words; a phrase stays as it is", () => {
    expect(plainName("testHTTPClientFails")).toBe("http client fails");
    expect(plainName("test_user_can_login")).toBe("user can login");
    expect(plainName("`el usuario entra`")).toBe("el usuario entra");
  });

  it("a file without cases returns empty", () => {
    expect(testCases("export const item = { test: 1 };\nfunction describeUser() {}\n")).toEqual([]);
  });
});

describe("test cases in the index", () => {
  it("reads those of any language; a file that is just called Test is not a test", () => {
    const root = mkdtempSync(join(tmpdir(), "fb-cases-"));
    const write = (path: string, text: string) => {
      mkdirSync(dirname(join(root, path)), { recursive: true });
      writeFileSync(join(root, path), text);
    };
    write("src/cart.test.ts", 'it("suma", () => {});');
    write("src/generado.test.ts", "export const x = 1;");
    write("tests/test_payments.py", "def test_cobra():\n    pass\n");
    write("app/PaymentTest.php", "<?php class PaymentTest { public function testCobra() {} }");
    write("app/Entity/WellnessTest.php", "<?php class WellnessTest { public function getId() {} }");
    write("src/cart.ts", "export const x = 1;");
    write("tests/fixtures/data.test.ts", 'it("no account", () => {});');
    const x = { files: [{ path: "src/cart.test.ts", language: "ts", symbols: [] }, { path: "src/generado.test.ts", language: "ts", symbols: [] }, { path: "src/cart.ts", language: "ts", symbols: [] }] } as unknown as Extraction;
    addTestCases(readRepo(root), x);
    expect(x.files.map((a) => [a.path, a.language, a.cases?.map((c) => c.name)])).toEqual([
      ["app/PaymentTest.php", "php", ["cobra"]],
      ["src/cart.test.ts", "ts", ["suma"]],
      ["src/cart.ts", "ts", undefined],
      // It is a test by its name, but without readable cases: it is marked, empty.
      ["src/generado.test.ts", "ts", []],
      ["tests/test_payments.py", "py", ["cobra"]],
    ]);
  });
});
