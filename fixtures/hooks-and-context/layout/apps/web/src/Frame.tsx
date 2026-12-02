import { useEffect, useState } from "react";
import { Outlet } from "react-router-dom";

/** Layout de las rutas de adentro: pide la sesión y dibuja la pantalla en el <Outlet />. */
export function Frame() {
  const [name, setName] = useState("");
  useEffect(() => {
    fetch("/api/session").then((r) => r.json()).then((s) => setName(s.name));
  }, []);
  return (
    <main>
      <header>{name}</header>
      <Outlet />
    </main>
  );
}
