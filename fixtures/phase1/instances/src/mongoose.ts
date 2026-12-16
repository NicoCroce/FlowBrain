import mongoose from "mongoose";

const Note = mongoose.model("Note", new mongoose.Schema({ title: String }));

export async function rename(id: string, title: string) {
  const note = await Note.findById(id).populate("author");
  note.title = title;
  await note.save();
}
