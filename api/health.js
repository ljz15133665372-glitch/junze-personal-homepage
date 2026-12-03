import { handleHealth } from "../server/api.mjs";

export default function handler(req, res) {
  handleHealth(req, res);
}
