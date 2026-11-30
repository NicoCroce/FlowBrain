import { Router } from "express";
import { UserController } from "../controllers/user-controller";
import { UserService } from "../services/user-service";
import { UserRepository } from "../repositories/user-repository";
import { EmailNotifier } from "../notify/email-notifier";

const service = new UserService(new UserRepository(), new EmailNotifier());
const controller = new UserController(service);

export const usersRouter = Router();

usersRouter.get("/:id", controller.get);
usersRouter.put("/:id", (req, res) => controller.update(req, res));
usersRouter.post("/", async (req, res) => {
  const user = await service.register(req.body.email);
  res.status(201).json(user);
});
