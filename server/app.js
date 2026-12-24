import { existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import express from "express";
import { z } from "zod";
import { authenticate, hashPassword, requireRole, signToken, verifyPassword } from "./auth.js";
import { HttpError } from "./errors.js";
import { createTicketStore } from "./tickets.js";

const STATUS = z.enum(["open", "in_progress", "resolved", "closed"]);
const PRIORITY = z.enum(["low", "medium", "high"]);
const id = z.coerce.number().int().positive();

const schemas = {
  register: z.object({
    name: z.string().trim().min(1).max(100),
    email: z.string().trim().toLowerCase().pipe(z.email()),
    password: z.string().min(8).max(200),
  }),
  login: z.object({ email: z.string().trim(), password: z.string().max(200) }),
  create: z.object({
    title: z.string().trim().min(3).max(200),
    description: z.string().trim().min(1).max(5000),
    priority: PRIORITY.default("medium"),
  }),
  list: z.object({
    status: STATUS.optional(),
    priority: PRIORITY.optional(),
    assigneeId: id.optional(),
    page: z.coerce.number().int().min(1).max(100000).default(1),
    limit: z.coerce.number().int().min(1).max(100).default(20),
  }),
  status: z.object({ status: STATUS }),
  assign: z.object({ assigneeId: z.number().int().positive().nullable() }),
  comment: z.object({ body: z.string().trim().min(1).max(5000) }),
  role: z.object({ role: z.enum(["customer", "agent", "admin"]) }),
};

function parse(schema, input) {
  const result = schema.safeParse(input ?? {});
  if (result.success) return result.data;
  throw new HttpError(400, "Some fields are not valid",
    result.error.issues.map((issue) => ({ field: issue.path.join("."), message: issue.message })));
}

export function createApp({ db, jwtSecret, tickets = createTicketStore(db) }) {
  const app = express();
  app.disable("x-powered-by");
  app.use(express.json({ limit: "100kb" }));

  const api = express.Router();
  const publicUser = ({ id, name, email, role }) => ({ id, name, email, role });
  const findByEmail = db.prepare("SELECT * FROM users WHERE email = ?");
  const findUser = db.prepare("SELECT id, name, email, role FROM users WHERE id = ?");
  // Checked when the email is unknown, so both cases take the same time.
  const dummyHash = hashPassword("no such user");

  api.post("/auth/register", async (req, res) => {
    const { name, email, password } = parse(schemas.register, req.body);
    const hash = await hashPassword(password);
    if (findByEmail.get(email)) throw new HttpError(409, "This email is already registered");
    // New accounts are always customers; only an admin can change a role.
    const { lastInsertRowid } = db
      .prepare("INSERT INTO users (name, email, password_hash, role) VALUES (?, ?, ?, 'customer')")
      .run(name, email, hash);
    const user = findUser.get(Number(lastInsertRowid));
    res.status(201).json({ token: signToken(user, jwtSecret), user });
  });

  api.post("/auth/login", async (req, res) => {
    const { email, password } = parse(schemas.login, req.body);
    const user = findByEmail.get(email);
    const matches = await verifyPassword(password, user?.password_hash ?? (await dummyHash));
    if (!user || !matches) throw new HttpError(401, "Wrong email or password");
    res.json({ token: signToken(user, jwtSecret), user: publicUser(user) });
  });

  api.use(authenticate(db, jwtSecret));
  const staff = requireRole("agent", "admin");
  const admin = requireRole("admin");

  /** Customers get 404 for other people's tickets, so ticket ids reveal nothing. */
  function loadTicket(req) {
    const ticket = tickets.get(parse(id, req.params.id));
    if (!ticket || (req.user.role === "customer" && ticket.customer_id !== req.user.id)) {
      throw new HttpError(404, "Ticket not found");
    }
    return ticket;
  }

  api.get("/me", (req, res) => res.json(req.user));

  api.get("/tickets", (req, res) => {
    const query = parse(schemas.list, req.query);
    if (req.user.role === "customer") query.customerId = req.user.id;
    res.json(tickets.list(query));
  });

  api.post("/tickets", requireRole("customer"), (req, res) => {
    res.status(201).json(tickets.create(parse(schemas.create, req.body), req.user.id));
  });

  api.get("/tickets/:id", (req, res) => res.json(loadTicket(req)));

  api.patch("/tickets/:id/status", staff, (req, res) => {
    const { status } = parse(schemas.status, req.body);
    res.json(tickets.setStatus(loadTicket(req).id, status, req.user.id));
  });

  api.patch("/tickets/:id/assignee", staff, (req, res) => {
    const { assigneeId } = parse(schemas.assign, req.body);
    const ticket = loadTicket(req);
    if (req.user.role === "agent" && (assigneeId !== req.user.id || ticket.assignee_id !== null)) {
      throw new HttpError(403, "Agents can only take unassigned tickets for themselves");
    }
    if (assigneeId !== null && !["agent", "admin"].includes(findUser.get(assigneeId)?.role)) {
      throw new HttpError(400, "Tickets can only be assigned to staff");
    }
    res.json(tickets.assign(ticket.id, assigneeId, req.user.id));
  });

  api.post("/tickets/:id/comments", (req, res) => {
    const { body } = parse(schemas.comment, req.body);
    res.status(201).json(tickets.comment(loadTicket(req).id, req.user.id, body));
  });

  api.get("/staff", staff, (req, res) => {
    res.json(db.prepare("SELECT id, name, role FROM users WHERE role IN ('agent', 'admin') ORDER BY name").all());
  });

  api.patch("/users/:id/role", admin, (req, res) => {
    const { role } = parse(schemas.role, req.body);
    const userId = parse(id, req.params.id);
    if (userId === req.user.id) throw new HttpError(400, "You cannot change your own role");
    if (!findUser.get(userId)) throw new HttpError(404, "User not found");
    db.prepare("UPDATE users SET role = ? WHERE id = ?").run(role, userId);
    res.json(findUser.get(userId));
  });

  api.use(() => {
    throw new HttpError(404, "Not found");
  });
  app.use("/api", api);

  const dist = fileURLToPath(new URL("../client/dist", import.meta.url));
  if (existsSync(dist)) app.use(express.static(dist));

  app.use((error, req, res, next) => {
    if (res.headersSent) return next(error);
    const status = error.status ?? 500;
    if (status >= 500) console.error(error);
    res.status(status).json({
      error: status >= 500 ? "Something went wrong" : error.message,
      details: error.details,
    });
  });
  return app;
}
