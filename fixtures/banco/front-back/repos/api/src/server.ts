import cors from "cors";
import express from "express";
import { requireMember } from "./middleware";
import { booksRouter } from "./routes/books";
import { loansRouter } from "./routes/loans";

const app = express();
app.use(cors());
app.use(express.json());

app.use("/api/books", booksRouter);
app.use("/api/loans", requireMember, loansRouter);

app.listen(4000);
