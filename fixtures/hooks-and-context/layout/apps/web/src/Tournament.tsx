import { Route, Routes, Switch, useRouteMatch } from "react-router-dom";
import { Lists } from "./Lists";
import { Orphan } from "./Orphan";

/** React Router 5: las rutas hijas se arman con el `path` con el que se montó esta pantalla. */
export function Tournament() {
  const { path } = useRouteMatch();
  return (
    <Switch>
      <Route path={`${path}/lists`}>
        <Lists />
      </Route>
    </Switch>
  );
}

/** Rutas relativas en un componente que ninguna ruta monta: no se sabe bajo qué ruta quedan. */
export function Loose() {
  return (
    <Routes>
      <Route path="lost" element={<Orphan />} />
    </Routes>
  );
}

/** React Router 5 con el `url` de un componente que ninguna ruta monta: queda pendiente. */
export function Lost() {
  const { url } = useRouteMatch();
  return (
    <Route path={`${url}/x`}>
      <Orphan />
    </Route>
  );
}
