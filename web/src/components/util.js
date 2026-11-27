export const fmtDate = (d, year = false) =>
  d ? new Date(d + 'T00:00:00').toLocaleDateString('en-GB', { day: 'numeric', month: 'short', ...(year ? { year: 'numeric' } : {}) }) : '—';

export const fmtTime = (iso) =>
  iso ? new Date(iso).toLocaleString('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }) : '';

export const shortSprint = (name) => name.replace(/^.*?(sprint\s*)/i, 'Sprint ');

export const catClass = { done: 'done', indeterminate: 'fly', new: 'todo' };
