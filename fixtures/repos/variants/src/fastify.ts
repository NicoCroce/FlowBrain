import Fastify from "fastify";

interface Login {
  user: string;
}
interface Session {
  token: string;
}

const app = Fastify();
app.post<{ Body: Login; Reply: Session }>("/login", async () => ({ token: "t" }));
