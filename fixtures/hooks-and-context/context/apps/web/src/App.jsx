import { BrowserRouter, Route, Routes } from "react-router-dom";
import { SessionProvider } from "./context/SessionProvider";
import { CartProvider } from "./context/Cart";
import { Login } from "./pages/Login";
import { Profile } from "./pages/Profile";
import { Shop } from "./pages/Shop";

export function App() {
  return (
    <SessionProvider>
      <CartProvider>
        <BrowserRouter>
          <Routes>
            <Route path="/login" element={<Login />} />
            <Route path="/profile" element={<Profile />} />
            <Route path="/shop" element={<Shop />} />
          </Routes>
        </BrowserRouter>
      </CartProvider>
    </SessionProvider>
  );
}
