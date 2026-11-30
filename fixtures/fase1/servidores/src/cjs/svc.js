const axios = require("axios");

exports.listar = function () {
  return otra();
};
module.exports.remota = () => axios.get("/externo/v1/cosas");
function otra() {
  return 1;
}
