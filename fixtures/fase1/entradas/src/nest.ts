import { Processor, Process } from "@nestjs/bull";
import { EventPattern } from "@nestjs/microservices";
import { SubscribeMessage, WebSocketGateway } from "@nestjs/websockets";
import { Command, CommandRunner } from "nest-commander";
import { EventSubscriber } from "typeorm";
import { svc } from "./servicio";

@Processor("correos")
export class CorreosProcessor {
  @Process("bienvenida")
  bienvenida() {
    return svc.auditar();
  }
}

export class Eventos {
  @EventPattern("pedido.creado")
  alCrear() {
    return svc.auditar();
  }
}

@WebSocketGateway()
export class Chat {
  @SubscribeMessage("mensaje")
  recibir() {
    return svc.auditar();
  }
}

@Command({ name: "limpiar", description: "borra lo viejo" })
export class Limpiar extends CommandRunner {
  async run() {
    svc.auditar();
  }
}

export class Usuario {}

@EventSubscriber()
export class UsuarioSubscriber {
  listenTo() {
    return Usuario;
  }
  afterInsert() {
    svc.auditar();
  }
}
