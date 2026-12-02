import { Worker } from "bullmq";
import Queue from "bull";
import { Kafka } from "kafkajs";
import { Command } from "commander";
import { svc } from "./service";

new Worker("audit", async () => {
  svc.audit();
});

const images = new Queue("images");
images.process("thumbnail", async () => svc.audit());

const consumer = new Kafka({ brokers: [] }).consumer({ groupId: "g" });
await consumer.subscribe({ topic: "payments" });
await consumer.run({ eachMessage: async () => svc.audit() });

const program = new Command();
program.command("import <file>").action(() => svc.audit());
