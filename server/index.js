import { randomBytes } from "node:crypto";
import { createApp } from "./app.js";
import { openDb } from "./db.js";

let jwtSecret = process.env.JWT_SECRET;
if (!jwtSecret) {
  if (process.env.NODE_ENV === "production") throw new Error("Set JWT_SECRET");
  jwtSecret = randomBytes(32).toString("hex");
  console.log("JWT_SECRET is not set: using a random one, so restarts sign everyone out");
}
const port = Number(process.env.PORT ?? 3001);
const db = openDb(process.env.DB_PATH ?? "data/tickets.db");
createApp({ db, jwtSecret }).listen(port, "127.0.0.1", () => console.log(`http://localhost:${port}`));
