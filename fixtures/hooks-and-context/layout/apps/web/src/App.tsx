import { BrowserRouter, Route, Routes } from "react-router-dom";
import { Frame } from "./Frame";
import { Home } from "./Home";
import { Admin } from "./Admin";
import { Tournament } from "./Tournament";

export function App() {
  return (
    <BrowserRouter>
      <Routes>
        <Route element={<Frame />}>
          <Route path="/" element={<Home />} />
          <Route path="/admin/*" element={<Admin />} />
        </Route>
        <Route path="/tournaments/:id" element={<Tournament />} />
      </Routes>
    </BrowserRouter>
  );
}
