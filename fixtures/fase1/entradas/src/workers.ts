import { Worker } from "bullmq";
import Queue from "bull";
import { Kafka } from "kafkajs";
import { Command } from "commander";
import { svc } from "./servicio";

new Worker("auditoria", async () => {
  svc.auditar();
});

const imagenes = new Queue("imagenes");
imagenes.process("miniatura", async () => svc.auditar());

const consumer = new Kafka({ brokers: [] }).consumer({ groupId: "g" });
await consumer.subscribe({ topic: "pagos" });
await consumer.run({ eachMessage: async () => svc.auditar() });

const program = new Command();
program.command("importar <archivo>").action(() => svc.auditar());
