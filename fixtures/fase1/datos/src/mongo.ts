import type { Db } from "mongodb";

export class Bitacora {
  constructor(private readonly db: Db) {}

  anotar(evento: string) {
    return this.db.collection("bitacora").insertOne({ evento, fecha: new Date() });
  }
  porEvento(evento: string) {
    const col = this.db.collection("bitacora");
    return col.find({ evento });
  }
}
