import axios from "axios";

const instance = axios.create({ baseURL: "http://users:8080" });

export default instance;
