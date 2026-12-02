import { useEffect } from "react";
import { Route, Routes } from "react-router-dom";
import { Users } from "./Users";
import { User } from "./User";

/** Montada en /admin/*: sus rutas son relativas a esa (rutas descendientes de React Router 6). */
export function Admin() {
  useEffect(() => {
    fetch("/api/permissions");
  }, []);
  return (
    <Routes>
      <Route path="users" element={<Users />} />
      <Route path="users/:uid" element={<User />} />
    </Routes>
  );
}
