import * as grpc from "@grpc/grpc-js";
import * as loader from "@grpc/proto-loader";
import { deduct } from "./inventory";

const definition = loader.loadSync("../../proto/orders.proto");
const proto = grpc.loadPackageDefinition(definition) as any;

export function book(call: { request: { id: string } }, responder: (e: null, r: object) => void) {
  deduct(call.request.id);
  responder(null, { id: call.request.id });
}

export function start() {
  const server = new grpc.Server();
  server.addService(proto.orders.v1.Stock.service, { book });
  server.bindAsync("0.0.0.0:50051", grpc.ServerCredentials.createInsecure(), () => server.start());
}
