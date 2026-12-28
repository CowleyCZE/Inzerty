/**
 * INZ-04: docs/datovy-model-a-migrace.md nesmí zastarat vůči schématu.
 * Čte zdrojové texty (schema.ts, init.ts) a dokument; DB neotevírá.
 * Nová tabulka/sloupec/tabulka v clearDatabase bez záznamu v dokumentu
 * test shodí – dokument se pak musí doplnit ve stejném PR.
 */
import { describe, it, expect } from 'vitest';
import fs from 'node:fs';

const read = (rel: string) => fs.readFileSync(new URL(rel, import.meta.url), 'utf8');
const schema = read('./schema.ts');
const init = read('./init.ts');
const doc = read('../../../docs/datovy-model-a-migrace.md');

const tables = [...`${schema}\n${init}`.matchAll(/CREATE TABLE IF NOT EXISTS\s+([a-z_]+)/g)]
  .map((m) => m[1]!);

describe('INZ-04 datový model: dokumentace vs schéma', () => {
  it('každá tabulka ze schématu je v dokumentu a počet sedí', () => {
    expect(tables.length).toBeGreaterThan(0);
    expect(new Set(tables).size).toBe(tables.length);
    for (const table of tables) expect(doc, table).toContain(`\`${table}\``);
    expect(doc).toContain(`Tabulky podle domén (${tables.length})`);
  });
  it('každá sloupcová migrace ads je v dokumentu', () => {
    const migrations = [...schema.matchAll(/\{ name: '([a-z_]+)', ddl:/g)].map((m) => m[1]!);
    expect(migrations.length).toBeGreaterThan(0);
    for (const name of migrations) expect(doc, name).toContain(`\`${name}\``);
  });
  it('každá tabulka mazaná v clearDatabase je v dokumentu', () => {
    const block = init.match(/const dataTables = \[([\s\S]*?)\];/)?.[1] ?? '';
    const cleared = [...block.matchAll(/'([a-z_]+)'/g)].map((m) => m[1]!);
    expect(cleared.length).toBeGreaterThan(0);
    for (const table of cleared) expect(doc, table).toContain(`\`${table}\``);
    expect(doc).toContain(`maže jen ${cleared.length} datových tabulek`);
  });
});
