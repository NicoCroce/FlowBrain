import { All, Controller, Get, Post, Version, VERSION_NEUTRAL } from "@nestjs/common";

const BASE = "pedidos";

@Controller(BASE)
export class PedidosController {
  @Get(":id")
  ver() {
    return {};
  }
  @Get(["a", "b"])
  dos() {
    return {};
  }
  @All("todo")
  todo() {
    return {};
  }
  @Version("2")
  @Post()
  crear() {
    return {};
  }
}

@Controller({ path: "ordenes", version: "3" })
export class OrdenesController {
  @Get(":id")
  ver() {
    return {};
  }
}

@Controller("health")
export class HealthController {
  @Get()
  ok() {
    return "ok";
  }
}

@Controller({ path: "neutro", version: VERSION_NEUTRAL })
export class NeutroController {
  @Get()
  ok() {
    return "ok";
  }
}
