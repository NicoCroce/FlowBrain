import { BrowserRouter, Route, Routes } from "react-router-dom";
import { Orders } from "./pages/Orders";
import { Order } from "./pages/Order";

export function App() {
  return (
    <BrowserRouter>
      <Routes>
        <Route path="/orders" element={<Orders />} />
        <Route path="/orders/:id" element={<Order id="1" />} />
      </Routes>
    </BrowserRouter>
  );
}
