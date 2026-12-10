// A quarter of migrations.cases.ts, which says why.
(globalThis as { MIGRATIONS_PART?: number }).MIGRATIONS_PART = 1;
await import('./migrations.cases.js');
