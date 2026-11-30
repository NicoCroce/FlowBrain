import mongoose from "mongoose";

const schema = new mongoose.Schema({ titulo: String });
export const Nota = mongoose.model("Nota", schema, "notas");

export function porTitulo(titulo: string) {
  return Nota.find({ titulo });
}
export function marcar(id: string) {
  return Nota.updateOne({ _id: id }, { $set: { leida: true } });
}
