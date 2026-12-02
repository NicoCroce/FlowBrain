import { useEffect, useState } from "react";

export function usePermissions() {
  const [permissions, setPermissions] = useState([]);
  useEffect(() => {
    fetch("/api/permissions").then((r) => r.json()).then(setPermissions);
  }, []);
  return permissions;
}
