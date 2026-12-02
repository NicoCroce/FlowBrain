import type { Db } from "mongodb";

export class Log {
  constructor(private readonly db: Db) {}

  annotate(event: string) {
    return this.db.collection("log").insertOne({ event, date: new Date() });
  }
  porEvent(event: string) {
    const col = this.db.collection("log");
    return col.find({ event });
  }
}
