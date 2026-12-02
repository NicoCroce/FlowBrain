import { findUser } from "../../utils/users";

export default defineEventHandler((event: any) => {
  return findUser(event.context.params.id);
});
