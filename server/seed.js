// Fills an empty database with demo users and tickets, for local use only.
import { hashPassword } from "./auth.js";
import { openDb } from "./db.js";
import { createTicketStore } from "./tickets.js";

const db = openDb(process.env.DB_PATH ?? "data/tickets.db");
if (db.prepare("SELECT 1 FROM users").get()) {
  console.log("The database already has users; nothing changed");
} else {
  const hash = await hashPassword("demo-password");
  const add = db.prepare("INSERT INTO users (name, email, password_hash, role) VALUES (?, ?, ?, ?)");
  const user = (name, email, role) => Number(add.run(name, email, hash, role).lastInsertRowid);
  const admin = user("Asha Admin", "admin@example.com", "admin");
  const agent = user("Arun Agent", "agent@example.com", "agent");
  const customer = user("Chitra Customer", "customer@example.com", "customer");
  const other = user("Omar Other", "other@example.com", "customer");

  const store = createTicketStore(db);
  const make = (title, description, priority, by) => store.create({ title, description, priority }, by).id;
  const login = make("Cannot sign in after password reset", "The new password is rejected.", "high", customer);
  store.assign(login, agent, admin);
  store.setStatus(login, "in_progress", agent);
  store.comment(login, agent, "Looking into this now. Which browser are you using?");
  make("Invoice shows the wrong address", "Our office moved last month.", "medium", customer);
  make("How do I export my data?", "I need a CSV of last year's orders.", "low", other);
  console.log("Added demo users; see the README for sign-in details");
}
