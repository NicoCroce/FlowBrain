import axios from "axios";
import { api } from "./client.js";

interface Signup {
  name: string;
}

export async function usar(id: string, signup: Signup) {
  await api.get(`/users/${id}`);
  await api.post("/users", signup);
  await axios({ url: "https://hooks.slack.example/services/x", method: "post", data: signup });
  await fetch("/api/health");
  await fetch(`https://${process.env.HOST}/x`);
}
