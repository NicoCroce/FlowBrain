import { sana } from "./roto";
import { nada } from "./falta";
import { otra } from "@/movido/otra";
import lodash from "lodash";
import "./estilos.css";
import logo from "@/img/logo.svg";

export function usa() {
  sana();
  nada();
  otra();
  return [lodash, logo];
}
