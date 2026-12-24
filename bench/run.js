// Measures API response time over HTTP, before and after the optimizations.
//   npm run bench
import assert from "node:assert/strict";
import { copyFileSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { cpus, tmpdir } from "node:os";
import { join } from "node:path";
import { createApp } from "../server/app.js";
import { signToken } from "../server/auth.js";
import { openDb, transaction } from "../server/db.js";
import { createTicketStore } from "../server/tickets.js";
import { createSlowTicketStore } from "./slow-store.js";

const TICKETS = Number(process.env.TICKETS ?? 20000);
const ROUNDS = Number(process.env.ROUNDS ?? 40);
const WARMUP = 5;
const CUSTOMERS = Math.ceil(TICKETS / 20);
const AGENTS = 25;
const SECRET = "benchmark-only";

let state = 12345; // fixed seed, so every run uses the same data
const random = (n) => {
  state = (Math.imul(state, 1103515245) + 12345) & 0x7fffffff;
  return Math.floor((state / 0x80000000) * n);
};

function fill(db) {
  const add = (table, cols) =>
    db.prepare(`INSERT INTO ${table} (${cols}) VALUES (${cols.split(",").map(() => "?").join(",")})`);
  const user = add("users", "name,email,password_hash,role");
  const ticket = add("tickets", "title,description,priority,status,customer_id,assignee_id,created_at,updated_at");
  const comment = add("comments", "ticket_id,author_id,body,created_at");
  const event = add("ticket_events", "ticket_id,actor_id,field,old_value,new_value,created_at");
  transaction(db, () => {
    for (let i = 1; i <= AGENTS; i++) user.run(`Agent ${i}`, `agent${i}@example.com`, "-", "agent");
    for (let i = 1; i <= CUSTOMERS; i++) user.run(`Customer ${i}`, `customer${i}@example.com`, "-", "customer");
    for (let id = 1; id <= TICKETS; id++) {
      const time = new Date(1.7e12 + random(3e7) * 1000).toISOString();
      const roll = random(100); // most tickets in a real help desk are already closed
      const status = roll < 80 ? "closed" : roll < 88 ? "resolved" : roll < 94 ? "in_progress" : "open";
      const customer = AGENTS + 1 + random(CUSTOMERS);
      const agent = 1 + random(AGENTS);
      ticket.run(`Problem ${id}`, "Details of the problem. ".repeat(10), ["low", "medium", "high"][random(3)],
        status, customer, status === "open" ? null : agent, time, time);
      for (let c = random(6); c > 0; c--) comment.run(id, c % 2 ? customer : agent, "A reply about this ticket.", time);
      if (status !== "open") event.run(id, agent, "status", "open", "in_progress", time);
    }
  });
}

const VARIANTS = [
  { name: "before", indexes: false, store: createSlowTicketStore },
  { name: "indexes only", indexes: true, store: createSlowTicketStore },
  { name: "queries only", indexes: false, store: createTicketStore },
  { name: "both", indexes: true, store: createTicketStore },
];

const dir = mkdtempSync(join(tmpdir(), "ticket-bench-"));
const running = [];
try {
  const base = join(dir, "base.db");
  const seed = openDb(base, { indexes: false });
  fill(seed);
  const comments = seed.prepare("SELECT COUNT(*) AS n FROM comments").get().n;
  seed.exec("PRAGMA wal_checkpoint(TRUNCATE)");
  seed.close();

  for (const [i, variant] of VARIANTS.entries()) {
    const file = join(dir, `${i}.db`);
    copyFileSync(base, file);
    const db = openDb(file, { indexes: variant.indexes });
    const server = createApp({ db, jwtSecret: SECRET, tickets: variant.store(db) }).listen(0, "127.0.0.1");
    await new Promise((resolve) => server.once("listening", resolve));
    running.push({ ...variant, db, server, url: `http://127.0.0.1:${server.address().port}/api` });
  }

  const customer = () => AGENTS + 1 + random(CUSTOMERS);
  const REQUESTS = {
    "List open tickets (agent)": () => [1, `/tickets?status=open&page=${1 + random(5)}`],
    "List my assigned tickets (agent)": () => { const a = 1 + random(AGENTS); return [a, `/tickets?assigneeId=${a}`]; },
    "List my tickets (customer)": () => [customer(), "/tickets"],
    "Open one ticket (agent)": () => [1, `/tickets/${1 + random(TICKETS)}`],
  };

  const median = (values) => values.toSorted((a, b) => a - b)[Math.floor(values.length / 2)];
  const p95 = (values) => values.toSorted((a, b) => a - b)[Math.floor(values.length * 0.95)];
  const results = {};
  for (const [label, make] of Object.entries(REQUESTS)) {
    const times = Object.fromEntries(running.map((v) => [v.name, []]));
    for (let round = 0; round < ROUNDS + WARMUP; round++) {
      const [userId, path] = make();
      const headers = { Authorization: `Bearer ${signToken({ id: userId }, SECRET)}` };
      let expected;
      // Every version gets the same request; the starting one rotates so none is favoured.
      for (let k = 0; k < running.length; k++) {
        const variant = running[(round + k) % running.length];
        const start = performance.now();
        const response = await fetch(variant.url + path, { headers });
        const text = await response.text();
        const elapsed = performance.now() - start;
        assert.equal(response.status, 200);
        const body = JSON.parse(text);
        expected ??= body;
        assert.deepEqual(body, expected);
        if (round >= WARMUP) times[variant.name].push(elapsed);
      }
    }
    results[label] = Object.fromEntries(Object.entries(times).map(([name, t]) => [name, { median: median(t), p95: p95(t) }]));
  }

  const show = (n) => n.toFixed(2).padStart(9);
  console.log(`${TICKETS} tickets, ${comments} comments, ${ROUNDS} requests each. Median ms:\n`);
  console.log("Request".padEnd(34), ...VARIANTS.map((v) => v.name.padStart(13)), "   less time");
  for (const [label, row] of Object.entries(results)) {
    const saved = 100 * (1 - row.both.median / row.before.median);
    console.log(label.padEnd(34), ...VARIANTS.map((v) => show(row[v.name].median).padStart(13)), `${saved.toFixed(0)}%`.padStart(12));
  }
  writeFileSync(new URL("./results.json", import.meta.url), JSON.stringify({
    node: process.version, cpu: cpus()[0].model, tickets: TICKETS, comments, requests: ROUNDS, unit: "ms", results,
  }, null, 2) + "\n");
} finally {
  for (const { server, db } of running) {
    server.closeAllConnections();
    server.close();
    db.close();
  }
  rmSync(dir, { recursive: true, force: true });
}
