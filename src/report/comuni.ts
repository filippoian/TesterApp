// Piccole funzioni usate da più parti del report.

/** Testo reso innocuo dentro l'HTML. */
export const e = (t: unknown) => String(t ?? '').replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
export const secondi = (ms: number) => `${(ms / 1000).toFixed(1).replace('.', ',')} s`;
