import { transaction } from "./db.js";
import { HttpError } from "./errors.js";

export const NEXT_STATUS = {
  open: ["in_progress", "closed"],
  in_progress: ["open", "resolved"],
  resolved: ["in_progress", "closed"],
  closed: ["open"],
};

/** Builds the WHERE clause. Column names are fixed here; values are always bound. */
export function buildFilter({ status, priority, customerId, assigneeId }) {
  const parts = [];
  const values = [];
  for (const [column, value] of [
    ["status", status], ["priority", priority], ["customer_id", customerId], ["assignee_id", assigneeId],
  ]) {
    if (value !== undefined) {
      parts.push(`${column} = ?`);
      values.push(value);
    }
  }
  return { where: parts.length ? `WHERE ${parts.join(" AND ")}` : "", values };
}

export function createTicketStore(db) {
  const now = () => new Date().toISOString();
  const findRow = db.prepare("SELECT * FROM tickets WHERE id = ?");
  const addEvent = db.prepare(
    "INSERT INTO ticket_events (ticket_id, actor_id, field, old_value, new_value, created_at) VALUES (?, ?, ?, ?, ?, ?)",
  );

  return {
    list({ page = 1, limit = 20, ...filters }) {
      const { where, values } = buildFilter(filters);
      // Pick the page of tickets first, then look up names and counts for only those rows.
      const tickets = db.prepare(`
        WITH page AS (
          SELECT id, title, priority, status, customer_id, assignee_id, created_at, updated_at
          FROM tickets ${where} ORDER BY created_at DESC, id DESC LIMIT ? OFFSET ?
        )
        SELECT page.*, c.name AS customer_name, a.name AS assignee_name,
               (SELECT COUNT(*) FROM comments WHERE ticket_id = page.id) AS comment_count
        FROM page
        JOIN users c ON c.id = page.customer_id
        LEFT JOIN users a ON a.id = page.assignee_id
        ORDER BY page.created_at DESC, page.id DESC`).all(...values, limit, (page - 1) * limit);
      const { total } = db.prepare(`SELECT COUNT(*) AS total FROM tickets ${where}`).get(...values);
      return { tickets, total, page, limit };
    },

    get(id) {
      const ticket = db.prepare(`
        SELECT t.*, c.name AS customer_name, a.name AS assignee_name
        FROM tickets t
        JOIN users c ON c.id = t.customer_id
        LEFT JOIN users a ON a.id = t.assignee_id
        WHERE t.id = ?`).get(id);
      if (!ticket) return undefined;
      const comments = db.prepare(`
        SELECT c.id, c.body, c.created_at, u.name AS author_name, u.role AS author_role
        FROM comments c JOIN users u ON u.id = c.author_id
        WHERE c.ticket_id = ? ORDER BY c.id`).all(id);
      const events = db.prepare(`
        SELECT e.id, e.field, e.old_value, e.new_value, e.created_at, u.name AS actor_name
        FROM ticket_events e JOIN users u ON u.id = e.actor_id
        WHERE e.ticket_id = ? ORDER BY e.id`).all(id);
      return { ...ticket, comments, events };
    },

    create({ title, description, priority }, customerId) {
      const time = now();
      const { lastInsertRowid } = db.prepare(`
        INSERT INTO tickets (title, description, priority, customer_id, created_at, updated_at)
        VALUES (?, ?, ?, ?, ?, ?)`).run(title, description, priority, customerId, time, time);
      return this.get(Number(lastInsertRowid));
    },

    setStatus(id, status, actorId) {
      transaction(db, () => {
        const ticket = findRow.get(id);
        if (!NEXT_STATUS[ticket.status].includes(status)) {
          throw new HttpError(409, `A ticket cannot go from ${ticket.status} to ${status}`);
        }
        const time = now();
        db.prepare("UPDATE tickets SET status = ?, updated_at = ? WHERE id = ?").run(status, time, id);
        addEvent.run(id, actorId, "status", ticket.status, status, time);
      });
      return this.get(id);
    },

    assign(id, assigneeId, actorId) {
      transaction(db, () => {
        const nameOf = (userId) =>
          userId === null ? null : db.prepare("SELECT name FROM users WHERE id = ?").get(userId).name;
        const ticket = findRow.get(id);
        if (ticket.assignee_id === assigneeId) return;
        const time = now();
        db.prepare("UPDATE tickets SET assignee_id = ?, updated_at = ? WHERE id = ?").run(assigneeId, time, id);
        addEvent.run(id, actorId, "assignee", nameOf(ticket.assignee_id), nameOf(assigneeId), time);
      });
      return this.get(id);
    },

    comment(id, authorId, body) {
      transaction(db, () => {
        const time = now();
        db.prepare("INSERT INTO comments (ticket_id, author_id, body, created_at) VALUES (?, ?, ?, ?)")
          .run(id, authorId, body, time);
        db.prepare("UPDATE tickets SET updated_at = ? WHERE id = ?").run(time, id);
      });
      return this.get(id);
    },
  };
}
