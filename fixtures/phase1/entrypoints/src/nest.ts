import { Processor, Process } from "@nestjs/bull";
import { EventPattern } from "@nestjs/microservices";
import { SubscribeMessage, WebSocketGateway } from "@nestjs/websockets";
import { Command, CommandRunner } from "nest-commander";
import { EventSubscriber } from "typeorm";
import { svc } from "./service";

@Processor("emails")
export class EmailsProcessor {
  @Process("bienvenida")
  bienvenida() {
    return svc.audit();
  }
}

export class Events {
  @EventPattern("order.created")
  onCreate() {
    return svc.audit();
  }
}

@WebSocketGateway()
export class Chat {
  @SubscribeMessage("message")
  receive() {
    return svc.audit();
  }
}

@Command({ name: "clean", description: "borra lo viejo" })
export class Clean extends CommandRunner {
  async run() {
    svc.audit();
  }
}

export class User {}

@EventSubscriber()
export class UserSubscriber {
  listenTo() {
    return User;
  }
  afterInsert() {
    svc.audit();
  }
}
