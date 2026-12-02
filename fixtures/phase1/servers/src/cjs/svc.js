const axios = require("axios");

exports.list = function () {
  return other();
};
module.exports.remote = () => axios.get("/external/v1/things");
function other() {
  return 1;
}
