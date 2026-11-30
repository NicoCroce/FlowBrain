import type { Request, Response } from "express";
import { UserService } from "../services/user-service";

export class UserController {
  constructor(private readonly service: UserService) {}

  get = async (req: Request, res: Response) => {
    const user = await this.service.get(Number(req.params.id));
    res.json(user);
  };

  async update(req: Request, res: Response) {
    await this.service.rename({ id: Number(req.params.id), email: req.body.email });
    res.status(204).end();
  }
}
