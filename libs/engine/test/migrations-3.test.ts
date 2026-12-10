// A quarter of migrations.cases.ts, which says why.
(globalThis as { MIGRATIONS_PART?: number }).MIGRATIONS_PART = 3;
await import('./migrations.cases.js');
