import { useCallback, useContext, useState } from "react";
import { SessionContext } from "./SessionContext";
import { usePermissions } from "./usePermissions";

/** Store de la sesión: las funciones que llaman al back viven acá y se publican en el contexto. */
export function SessionProvider({ children }) {
  const [user, setUser] = useState(null);
  const permissions = usePermissions();
  const saveToken = async (t) => {
    await fetch("/api/token", { method: "PUT", body: t });
  };
  const enter = async (data) => {
    const r = await fetch("/api/login", { method: "POST", body: JSON.stringify(data) });
    const u = await r.json();
    await saveToken(u.token);
    setUser(u);
  };
  const exit = useCallback(() => {
    fetch("/api/logout", { method: "POST" });
    setUser(null);
  }, []);
  return <SessionContext.Provider value={{ user, permissions, enter, close: exit }}>{children}</SessionContext.Provider>;
}

/** Hook del contexto: el Provider es obligatorio. */
export function useSession() {
  const c = useContext(SessionContext);
  if (!c) throw new Error("useSession outside de SessionProvider");
  return c;
}
