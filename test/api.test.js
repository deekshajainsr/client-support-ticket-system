import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { createApp } from "../server/app.js";
import { hashPassword } from "../server/auth.js";
import { openDb } from "../server/db.js";
import { createSlowTicketStore } from "../bench/slow-store.js";
import { createTicketStore } from "../server/tickets.js";

const PASSWORD = "test-password";
const db = openDb(":memory:");
const token = {};
const ids = {};
let server;

async function call(who, method, path, body) {
  const response = await fetch(`http://127.0.0.1:${server.address().port}/api${path}`, {
    method,
    headers: { "Content-Type": "application/json", ...(who && { Authorization: `Bearer ${token[who] ?? who}` }) },
    body: body && (typeof body === "string" ? body : JSON.stringify(body)),
  });
  return { status: response.status, body: await response.json() };
}
// Compares what a client would receive.
const asJson = (value) => JSON.parse(JSON.stringify(value));
const newTicket = async (who = "customer") =>
  (await call(who, "POST", "/tickets", { title: "Printer broken", description: "It is on fire" })).body;

before(async () => {
  const hash = await hashPassword(PASSWORD);
  for (const [name, role] of [["customer", "customer"], ["other", "customer"], ["agent", "agent"], ["agent2", "agent"], ["admin", "admin"]]) {
    ids[name] = Number(db.prepare("INSERT INTO users (name, email, password_hash, role) VALUES (?, ?, ?, ?)")
      .run(name, `${name}@example.com`, hash, role).lastInsertRowid);
  }
  server = createApp({ db, jwtSecret: "test-secret" }).listen(0, "127.0.0.1");
  await new Promise((resolve) => server.once("listening", resolve));
  for (const name of Object.keys(ids)) {
    const { status, body } = await call(null, "POST", "/auth/login", { email: `${name}@example.com`, password: PASSWORD });
    assert.equal(status, 200);
    token[name] = body.token;
  }
});
after(() => { server.close(); db.close(); });

test("sign-in rejects a wrong password, an unknown email and a bad token", async () => {
  assert.equal((await call(null, "POST", "/auth/login", { email: "agent@example.com", password: "wrong" })).status, 401);
  assert.equal((await call(null, "POST", "/auth/login", { email: "no@example.com", password: "wrong" })).status, 401);
  assert.equal((await call(null, "GET", "/tickets")).status, 401);
  assert.equal((await call("not.a.token", "GET", "/tickets")).status, 401);
});

test("registering always creates a customer and never returns the password hash", async () => {
  const account = { name: "New", email: "New@Example.com", password: PASSWORD, role: "admin" };
  const { status, body } = await call(null, "POST", "/auth/register", account);
  assert.equal(status, 201);
  assert.deepEqual(Object.keys(body.user).sort(), ["email", "id", "name", "role"]);
  assert.equal(body.user.role, "customer");
  assert.equal((await call(null, "POST", "/auth/register", account)).status, 409);
});

test("a ticket can be created, assigned, worked on and closed, with history", async () => {
  const { id, status, priority } = await newTicket();
  assert.deepEqual([status, priority], ["open", "medium"]);
  assert.equal((await call("admin", "PATCH", `/tickets/${id}/assignee`, { assigneeId: ids.agent })).status, 200);
  for (const next of ["in_progress", "resolved", "closed"]) {
    assert.equal((await call("agent", "PATCH", `/tickets/${id}/status`, { status: next })).body.status, next);
  }
  await call("customer", "POST", `/tickets/${id}/comments`, { body: "Thank you" });
  const { body } = await call("customer", "GET", `/tickets/${id}`);
  assert.equal(body.assignee_name, "agent");
  assert.equal(body.comments[0].author_name, "customer");
  assert.deepEqual(body.events.map((e) => [e.field, e.old_value, e.new_value]), [
    ["assignee", null, "agent"], ["status", "open", "in_progress"],
    ["status", "in_progress", "resolved"], ["status", "resolved", "closed"],
  ]);
});

test("a status step that is not allowed is refused and leaves no history", async () => {
  const { id } = await newTicket();
  assert.equal((await call("agent", "PATCH", `/tickets/${id}/status`, { status: "resolved" })).status, 409);
  const { body } = await call("agent", "GET", `/tickets/${id}`);
  assert.deepEqual([body.status, body.events], ["open", []]);
});

test("customers cannot see or touch other customers' tickets, or do staff work", async () => {
  const { id } = await newTicket();
  assert.equal((await call("other", "GET", `/tickets/${id}`)).status, 404);
  assert.equal((await call("other", "POST", `/tickets/${id}/comments`, { body: "Hi" })).status, 404);
  assert.equal((await call("other", "GET", "/tickets")).body.total, 0);
  assert.equal((await call("customer", "PATCH", `/tickets/${id}/status`, { status: "closed" })).status, 403);
  assert.equal((await call("customer", "PATCH", `/tickets/${id}/assignee`, { assigneeId: ids.agent })).status, 403);
  assert.equal((await call("customer", "GET", "/staff")).status, 403);
});

test("agents take only free tickets for themselves; admins assign any staff member", async () => {
  const { id } = await newTicket();
  const assign = (who, assigneeId) => call(who, "PATCH", `/tickets/${id}/assignee`, { assigneeId });
  assert.equal((await assign("agent", ids.agent2)).status, 403);
  assert.equal((await assign("agent", ids.agent)).status, 200);
  assert.equal((await assign("agent2", ids.agent2)).status, 403);
  assert.equal((await assign("admin", ids.agent2)).status, 200);
  assert.equal((await assign("admin", ids.customer)).status, 400);
  assert.equal((await assign("admin", null)).body.assignee_id, null);
});

test("only admins change roles, and the change applies at once", async () => {
  const path = `/users/${ids.agent2}/role`;
  assert.equal((await call("agent", "PATCH", path, { role: "admin" })).status, 403);
  assert.equal((await call("admin", "PATCH", `/users/${ids.admin}/role`, { role: "agent" })).status, 400);
  assert.equal((await call("admin", "PATCH", path, { role: "customer" })).status, 200);
  assert.equal((await call("agent2", "GET", "/staff")).status, 403);
  await call("admin", "PATCH", path, { role: "agent" });
});

test("bad input gets a clear 4xx answer", async () => {
  const short = await call("customer", "POST", "/tickets", { title: "x", description: "" });
  assert.equal(short.status, 400);
  assert.deepEqual(short.body.details.map((d) => d.field), ["title", "description"]);
  assert.equal((await call("customer", "POST", "/tickets", "{bad json")).status, 400);
  assert.equal((await call("agent", "GET", "/tickets?status=nope")).status, 400);
  assert.equal((await call("agent", "GET", "/tickets?limit=5000")).status, 400);
  assert.equal((await call("agent", "GET", "/tickets/abc")).status, 400);
  assert.equal((await call("agent", "GET", "/tickets/999999")).status, 404);
  assert.equal((await call("agent", "GET", "/tickets?status=open'%20OR%201=1--")).status, 400);
});

test("lists filter and page correctly, and match the benchmark's slow version", async () => {
  for (let i = 0; i < 5; i++) await newTicket();
  const first = (await call("agent", "GET", "/tickets?status=open&limit=3")).body;
  const second = (await call("agent", "GET", "/tickets?status=open&limit=3&page=2")).body;
  assert.equal(first.tickets.length, 3);
  assert.ok(first.tickets.every((t) => t.status === "open"));
  assert.ok(first.tickets.at(-1).id > second.tickets[0].id);
  const [fast, slow] = [createTicketStore(db), createSlowTicketStore(db)];
  for (const query of [{}, { status: "open" }, { customerId: ids.customer, page: 2, limit: 2 }]) {
    assert.deepEqual(asJson(slow.list(query)), asJson(fast.list(query)));
  }
  assert.deepEqual(asJson(slow.get(1)), asJson(fast.get(1)));
});
