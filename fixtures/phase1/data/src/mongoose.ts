import mongoose from "mongoose";

const schema = new mongoose.Schema({ title: String });
export const Note = mongoose.model("Note", schema, "notes");

export function porTitle(title: string) {
  return Note.find({ title });
}
export function mark(id: string) {
  return Note.updateOne({ _id: id }, { $set: { read: true } });
}
