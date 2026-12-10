// A quarter of migrations.cases.ts, which says why.
(globalThis as { MIGRATIONS_PART?: number }).MIGRATIONS_PART = 2;
await import('./migrations.cases.js');
