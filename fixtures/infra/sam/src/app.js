exports.list = async () => ({ statusCode: 200, body: "[]" });

module.exports.create = async (event) => ({ statusCode: 201, body: event.body });

exports.consume = async (event) => event.Records.length;
