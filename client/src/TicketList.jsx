import { useEffect, useState } from "react";
import { api } from "./api.js";
import { PRIORITY, STATUS, StatusBadge, when } from "./labels.jsx";

const LIMIT = 20;

export function TicketList({ user, onOpen, onNew }) {
  const [filters, setFilters] = useState({ status: "", priority: "", mine: false });
  const [page, setPage] = useState(1);
  const [data, setData] = useState(null);
  const [error, setError] = useState("");
  const isStaff = user.role !== "customer";

  useEffect(() => {
    let current = true; // ignore a slow reply for filters that have since changed
    const query = new URLSearchParams({ page, limit: LIMIT });
    if (filters.status) query.set("status", filters.status);
    if (filters.priority) query.set("priority", filters.priority);
    if (filters.mine) query.set("assigneeId", user.id);
    api(`/tickets?${query}`)
      .then((result) => { if (current) { setData(result); setError(""); } })
      .catch((e) => current && setError(e.message));
    return () => { current = false; };
  }, [filters, page, user.id]);

  const change = (part) => { setFilters({ ...filters, ...part }); setPage(1); };
  const pages = data ? Math.max(1, Math.ceil(data.total / LIMIT)) : 1;

  return (
    <section>
      <div className="row toolbar">
        <h1>{isStaff ? "All tickets" : "My tickets"}</h1>
        <select aria-label="Status" value={filters.status} onChange={(e) => change({ status: e.target.value })}>
          <option value="">Any status</option>
          {Object.entries(STATUS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
        </select>
        <select aria-label="Priority" value={filters.priority} onChange={(e) => change({ priority: e.target.value })}>
          <option value="">Any priority</option>
          {Object.entries(PRIORITY).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
        </select>
        {isStaff && (
          <label className="inline">
            <input type="checkbox" checked={filters.mine} onChange={(e) => change({ mine: e.target.checked })} />
            Assigned to me
          </label>
        )}
        {!isStaff && <button onClick={onNew}>New ticket</button>}
      </div>
      {error && <p className="error" role="alert">{error}</p>}
      {data?.tickets.length === 0 && <p className="empty">No tickets here.</p>}
      <ul className="tickets">
        {data?.tickets.map((t) => (
          <li key={t.id}>
            <button className="ticket" onClick={() => onOpen(t.id)}>
              <span className="title">#{t.id} {t.title}</span>
              <StatusBadge status={t.status} />
              <span className="meta">
                {PRIORITY[t.priority]} priority · {t.customer_name} · {t.assignee_name ?? "Unassigned"} ·{" "}
                {t.comment_count} {t.comment_count === 1 ? "comment" : "comments"} · {when(t.created_at)}
              </span>
            </button>
          </li>
        ))}
      </ul>
      {pages > 1 && (
        <div className="row">
          <button className="plain" disabled={page === 1} onClick={() => setPage(page - 1)}>Previous</button>
          <span>Page {page} of {pages}</span>
          <button className="plain" disabled={page >= pages} onClick={() => setPage(page + 1)}>Next</button>
        </div>
      )}
    </section>
  );
}
