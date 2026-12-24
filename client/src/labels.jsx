export const STATUS = { open: "Open", in_progress: "In progress", resolved: "Resolved", closed: "Closed" };
export const PRIORITY = { low: "Low", medium: "Medium", high: "High" };
export const StatusBadge = ({ status }) => <span className={`badge ${status}`}>{STATUS[status]}</span>;
export const when = (iso) => new Date(iso).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" });
