import { buildFilter } from "../server/tickets.js";

/**
 * The "before" version: same answers as server/tickets.js, but it runs extra
 * queries for every row (the N+1 pattern). Used only for the benchmark.
 */
export function createSlowTicketStore(db) {
  const user = (id) => db.prepare("SELECT name, role FROM users WHERE id = ?").get(id);
  const names = (t) => ({
    customer_name: user(t.customer_id).name,
    assignee_name: t.assignee_id === null ? null : user(t.assignee_id).name,
  });
  return {
    list({ page = 1, limit = 20, ...filters }) {
      const { where, values } = buildFilter(filters);
      const rows = db.prepare(`SELECT * FROM tickets ${where} ORDER BY created_at DESC, id DESC LIMIT ? OFFSET ?`)
        .all(...values, limit, (page - 1) * limit);
      const tickets = rows.map(({ description, ...t }) => ({
        ...t,
        ...names(t),
        comment_count: db.prepare("SELECT COUNT(*) AS n FROM comments WHERE ticket_id = ?").get(t.id).n,
      }));
      const { total } = db.prepare(`SELECT COUNT(*) AS total FROM tickets ${where}`).get(...values);
      return { tickets, total, page, limit };
    },
    get(id) {
      const ticket = db.prepare("SELECT * FROM tickets WHERE id = ?").get(id);
      if (!ticket) return undefined;
      const comments = db.prepare("SELECT * FROM comments WHERE ticket_id = ? ORDER BY id").all(id).map((c) => {
        const author = user(c.author_id);
        return { id: c.id, body: c.body, created_at: c.created_at, author_name: author.name, author_role: author.role };
      });
      const events = db.prepare("SELECT * FROM ticket_events WHERE ticket_id = ? ORDER BY id").all(id).map((e) => ({
        id: e.id, field: e.field, old_value: e.old_value, new_value: e.new_value,
        created_at: e.created_at, actor_name: user(e.actor_id).name,
      }));
      return { ...ticket, ...names(ticket), comments, events };
    },
  };
}
