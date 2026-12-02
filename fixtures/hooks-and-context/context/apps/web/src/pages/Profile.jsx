import { useContext } from "react";
import { SessionContext } from "../context/SessionContext";

export function Profile() {
  const session = useContext(SessionContext);
  return <button onClick={session.close}>{session.user}</button>;
}
