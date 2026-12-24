import { randomBytes, scrypt, timingSafeEqual } from "node:crypto";
import { promisify } from "node:util";
import jwt from "jsonwebtoken";
import { HttpError } from "./errors.js";

const scryptAsync = promisify(scrypt);

export async function hashPassword(password) {
  const salt = randomBytes(16);
  const key = await scryptAsync(password, salt, 64);
  return `${salt.toString("hex")}:${key.toString("hex")}`;
}

export async function verifyPassword(password, stored) {
  const [salt, key] = stored.split(":").map((part) => Buffer.from(part, "hex"));
  return timingSafeEqual(await scryptAsync(password, salt, 64), key);
}

export const signToken = (user, secret) =>
  jwt.sign({}, secret, { subject: String(user.id), expiresIn: "8h", algorithm: "HS256" });

/** Checks the token and loads the user, so a role change applies at once. */
export function authenticate(db, secret) {
  const findUser = db.prepare("SELECT id, name, email, role FROM users WHERE id = ?");
  return (req, res, next) => {
    const [scheme, token] = (req.get("authorization") ?? "").split(" ");
    let user;
    if (scheme === "Bearer" && token) {
      try {
        user = findUser.get(Number(jwt.verify(token, secret, { algorithms: ["HS256"] }).sub));
      } catch {
        // An invalid or expired token is handled like a missing one.
      }
    }
    if (!user) throw new HttpError(401, "Please sign in");
    req.user = user;
    next();
  };
}

export const requireRole = (...roles) => (req, res, next) => {
  if (!roles.includes(req.user.role)) throw new HttpError(403, "You do not have permission to do this");
  next();
};
