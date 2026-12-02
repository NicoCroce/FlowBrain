import { useEffect } from "react";

export function Users() {
  useEffect(() => {
    fetch("/api/users");
  }, []);
  return <ul />;
}
