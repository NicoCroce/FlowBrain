import { All, Controller, Get, Post, Version, VERSION_NEUTRAL } from "@nestjs/common";

const BASE = "orders";

@Controller(BASE)
export class OrdersController {
  @Get(":id")
  ver() {
    return {};
  }
  @Get(["a", "b"])
  dos() {
    return {};
  }
  @All("all")
  all() {
    return {};
  }
  @Version("2")
  @Post()
  create() {
    return {};
  }
}

@Controller({ path: "orders", version: "3" })
export class OrdersController {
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

@Controller({ path: "neutral", version: VERSION_NEUTRAL })
export class NeutralController {
  @Get()
  ok() {
    return "ok";
  }
}
