import { healthy } from "./broken";
import { nothing } from "./missing";
import { other } from "@/moved/other";
import lodash from "lodash";
import "./styles.css";
import logo from "@/img/logo.svg";

export function uses() {
  healthy();
  nothing();
  other();
  return [lodash, logo];
}
