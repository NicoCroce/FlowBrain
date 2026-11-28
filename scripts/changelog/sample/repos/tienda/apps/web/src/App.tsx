import { BrowserRouter, Routes, Route } from "react-router-dom";
import { Carrito } from "./pages/Carrito";
import { Checkout } from "./pages/Checkout";
import { Producto } from "./pages/Producto";

export function App() {
  return (
    <BrowserRouter>
      <Routes>
        <Route path="/carrito" element={<Carrito />} />
        <Route path="/checkout" element={<Checkout />} />
        <Route path="/productos/:id" element={<Producto />} />
      </Routes>
    </BrowserRouter>
  );
}
