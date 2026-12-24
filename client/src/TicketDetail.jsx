import { useEffect, useState } from "react";
import { api } from "./api.js";
import { PRIORITY, STATUS, StatusBadge, when } from "./labels.jsx";

// Mirrors NEXT_STATUS in server/tickets.js; the server makes the real check.
const NEXT = {
  open: ["in_progress", "closed"], in_progress: ["open", "resolved"],
  resolved: ["in_progress", "closed"], closed: ["open"],
};

const describe = (e) =>
  e.field === "status"
    ? `changed status from ${STATUS[e.old_value]} to ${STATUS[e.new_value]}`
    : e.new_value ? `assigned this to ${e.new_value}` : "removed the assignee";

export function TicketDetail({ id, user, onBack }) {
  const [ticket, setTicket] = useState(null);
  const [staff, setStaff] = useState([]);
  const [comment, setComment] = useState("");
  const [error, setError] = useState("");
  const isStaff = user.role !== "customer";

  useEffect(() => {
    api(`/tickets/${id}`).then(setTicket).catch((e) => setError(e.message));
    if (user.role === "admin") api("/staff").then(setStaff).catch((e) => setError(e.message));
  }, [id, user.role]);

  async function send(path, method, body) {
    try {
      setTicket(await api(`/tickets/${id}${path}`, { method, body }));
      setError("");
      return true;
    } catch (e) {
      setError(e.message);
      return false;
    }
  }

  async function addComment(event) {
    event.preventDefault();
    if (await send("/comments", "POST", { body: comment })) setComment("");
  }

  const back = <button className="plain" onClick={onBack}>← All tickets</button>;
  if (!ticket) return <section>{back}{error ? <p className="error" role="alert">{error}</p> : <p>Loading…</p>}</section>;

  return (
    <section>
      {back}
      <article className="card">
        <h1>#{ticket.id} {ticket.title}</h1>
        <p className="meta">
          <StatusBadge status={ticket.status} /> {PRIORITY[ticket.priority]} priority · {ticket.customer_name} ·{" "}
          {ticket.assignee_name ? `Assigned to ${ticket.assignee_name}` : "Unassigned"} · {when(ticket.created_at)}
        </p>
        <p className="body">{ticket.description}</p>
        {isStaff && (
          <div className="row">
            {NEXT[ticket.status].map((s) => (
              <button key={s} onClick={() => send("/status", "PATCH", { status: s })}>Mark as {STATUS[s].toLowerCase()}</button>
            ))}
            {user.role === "agent" && ticket.assignee_id === null && (
              <button onClick={() => send("/assignee", "PATCH", { assigneeId: user.id })}>Assign to me</button>
            )}
            {user.role === "admin" && (
              <select aria-label="Assignee" value={ticket.assignee_id ?? ""}
                onChange={(e) => send("/assignee", "PATCH", { assigneeId: e.target.value ? Number(e.target.value) : null })}>
                <option value="">Unassigned</option>
                {staff.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
              </select>
            )}
          </div>
        )}
        {error && <p className="error" role="alert">{error}</p>}
      </article>
      <h2>Comments</h2>
      {ticket.comments.length === 0 && <p className="empty">No comments yet.</p>}
      {ticket.comments.map((c) => (
        <div className="card" key={c.id}>
          <p className="meta">{c.author_name} ({c.author_role}) · {when(c.created_at)}</p>
          <p className="body">{c.body}</p>
        </div>
      ))}
      <form onSubmit={addComment}>
        <label>Add a comment
          <textarea value={comment} onChange={(e) => setComment(e.target.value)} required rows={3} maxLength={5000} />
        </label>
        <button>Send</button>
      </form>
      {ticket.events.length > 0 && (
        <>
          <h2>History</h2>
          <ul className="history">
            {ticket.events.map((e) => <li key={e.id}>{e.actor_name} {describe(e)} <span className="meta">{when(e.created_at)}</span></li>)}
          </ul>
        </>
      )}
    </section>
  );
}
