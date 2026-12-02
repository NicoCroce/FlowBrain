export function list() {
  return [];
}

export default function handler(req, res) {
  switch (req.method) {
    case "GET":
      return res.json(list());
    case "POST":
      return res.status(201).json({});
  }
}
