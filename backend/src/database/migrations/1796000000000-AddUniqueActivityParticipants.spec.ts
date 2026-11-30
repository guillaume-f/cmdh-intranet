import { getMetadataArgsStorage, QueryRunner } from 'typeorm';
import { AttendanceValidation } from '../../activities/entities/attendance-validation.entity';
import { Registration } from '../../activities/entities/registration.entity';
import { AddUniqueActivityParticipants1796000000000 } from './1796000000000-AddUniqueActivityParticipants';

// US-002 · C1 (migration) + C3 (entity metadata).
// D6 = A: no database — the QueryRunner is faked and assertions are made on the
// SQL text the migration emits. What MySQL does with it is NOT covered here (R1).
describe('AddUniqueActivityParticipants1796000000000 (US-002 C1/C3)', () => {
  const REG = 'registrations';
  const ATT = 'attendance_validations';
  const UQ_REG = 'UQ_registrations_activityId_userId';
  const UQ_ATT = 'UQ_attendance_validations_activityId_userId';

  type Call = { sql: string; params: unknown; structured: unknown };

  let migration: AddUniqueActivityParticipants1796000000000;
  let query: jest.Mock;
  let logSpy: jest.SpyInstance;

  /** Collapse whitespace and drop spaces just inside parentheses. */
  const normalize = (sql: string): string =>
    sql
      .replace(/\s+/g, ' ')
      .replace(/\(\s+/g, '(')
      .replace(/\s+\)/g, ')')
      .trim();

  const calls = (): Call[] =>
    (query.mock.calls as unknown[][]).map(([sql, params, structured]) => ({
      sql: normalize(String(sql)),
      params,
      structured,
    }));

  const deleteCallFor = (table: string): Call => {
    const found = calls().filter((c) =>
      new RegExp(`^DELETE\\b.*\\bFROM \`${table}\``, 'i').test(c.sql),
    );
    expect(found).toHaveLength(1);
    return found[0];
  };

  /**
   * Fake QueryRunner.query: DELETE → { affected } programmed per table,
   * SELECT … information_schema.STATISTICS → programmed rows, others → undefined.
   */
  const buildQueryRunner = (opts: {
    affected?: { [REG]?: number; [ATT]?: number };
    affectedMissing?: boolean;
    statisticsRows?: { [REG]?: unknown[]; [ATT]?: unknown[] };
  }): QueryRunner => {
    query = jest.fn((sql: string, params?: unknown[]) => {
      const s = normalize(sql);
      if (/^DELETE\b/i.test(s)) {
        if (opts.affectedMissing) return Promise.resolve({ raw: {} });
        const table = new RegExp(`FROM \`${ATT}\``).test(s) ? ATT : REG;
        return Promise.resolve({ raw: {}, affected: opts.affected?.[table] });
      }
      if (/information_schema\.STATISTICS/i.test(s)) {
        const table = (params ?? [])[0] as typeof REG | typeof ATT;
        return Promise.resolve(opts.statisticsRows?.[table] ?? []);
      }
      return Promise.resolve(undefined);
    });
    return { query } as unknown as QueryRunner;
  };

  beforeEach(() => {
    migration = new AddUniqueActivityParticipants1796000000000();
    logSpy = jest.spyOn(console, 'log').mockImplementation(() => undefined);
  });

  afterEach(() => {
    logSpy.mockRestore();
  });

  it('is named after its class/timestamp (migration naming convention)', () => {
    expect(migration.name).toBe('AddUniqueActivityParticipants1796000000000');
  });

  describe('up — de-duplication SQL', () => {
    /** Asserts the self-join DELETE contract for one table/date column. */
    const expectDedupDelete = (
      table: string,
      dateColumn: string,
      otherDateColumn: string,
    ) => {
      const call = deleteCallFor(table);
      const match = new RegExp(
        `^DELETE (\\w+) FROM \`${table}\` (?:AS )?\\1 INNER JOIN \`${table}\` (?:AS )?(\\w+) ON (.+)$`,
        'i',
      ).exec(call.sql);
      expect(match).not.toBeNull();
      const [, oldAlias, newAlias, condition] = match as RegExpExecArray;
      expect(oldAlias).not.toBe(newAlias);

      const col = (alias: string, column: string) => `${alias}\\.\`${column}\``;
      const eq = (column: string) =>
        new RegExp(
          `(${col(newAlias, column)} = ${col(oldAlias, column)}|${col(oldAlias, column)} = ${col(newAlias, column)})`,
        );

      // Same couple (activity × user): only rows sharing the couple are joined.
      expect(condition).toMatch(eq('activityId'));
      expect(condition).toMatch(eq('userId'));
      // Keep the latest date …
      expect(condition).toMatch(
        new RegExp(
          `${col(newAlias, dateColumn)} > ${col(oldAlias, dateColumn)}`,
        ),
      );
      // … and on an exact tie, keep exactly one (largest id).
      expect(condition).toMatch(
        new RegExp(
          `\\bOR \\(${col(newAlias, dateColumn)} = ${col(oldAlias, dateColumn)} AND ${col(newAlias, 'id')} > ${col(oldAlias, 'id')}\\)`,
          'i',
        ),
      );
      expect(condition).not.toContain(otherDateColumn);
      // D4: present/absent value is ignored.
      expect(condition).not.toMatch(/isPresent/);
      // Executed in structured mode to obtain QueryResult.affected.
      expect(call.structured).toBe(true);
      expect(call.params).toBeUndefined();
    };

    // Scenarios: « inscription la plus récente » / « même date » (registrations)
    it('deletes older registrations of a same couple, keeping the latest registeredAt and one row on ties', async () => {
      await migration.up(
        buildQueryRunner({ affected: { [REG]: 0, [ATT]: 0 } }),
      );
      expectDedupDelete(REG, 'registeredAt', 'validatedAt');
    });

    // Scenarios: présences « même valeur » / « contradictoires » / « même date de création »
    it('deletes older attendance validations of a same couple by validatedAt, regardless of isPresent, one row on ties', async () => {
      await migration.up(
        buildQueryRunner({ affected: { [REG]: 0, [ATT]: 0 } }),
      );
      expectDedupDelete(ATT, 'validatedAt', 'registeredAt');
    });

    // Scenario: Le dédoublonnage d'un couple ne touche pas les autres couples
    it('never deletes without the self-join on the couple (no unconditional DELETE)', async () => {
      await migration.up(
        buildQueryRunner({ affected: { [REG]: 3, [ATT]: 2 } }),
      );
      const deletes = calls().filter((c) => /^DELETE\b/i.test(c.sql));
      expect(deletes).toHaveLength(2);
      for (const d of deletes) {
        expect(d.sql).toMatch(/\bINNER JOIN\b/i);
        expect(d.sql).toMatch(/`activityId` = \w+\.`activityId`/);
        expect(d.sql).toMatch(/`userId` = \w+\.`userId`/);
      }
    });

    // Scenarios: base sans doublon inchangée / base vierge
    it('emits only the 2 DELETEs then the 2 CREATE UNIQUE INDEX, in order, and no other statement', async () => {
      await migration.up(
        buildQueryRunner({ affected: { [REG]: 0, [ATT]: 0 } }),
      );
      const sqls = calls().map((c) => c.sql);
      expect(sqls).toHaveLength(4);
      expect(sqls[0]).toMatch(new RegExp(`^DELETE \\w+ FROM \`${REG}\``));
      expect(sqls[1]).toMatch(new RegExp(`^DELETE \\w+ FROM \`${ATT}\``));
      expect(sqls[2]).toBe(
        `CREATE UNIQUE INDEX \`${UQ_REG}\` ON \`${REG}\` (\`activityId\`, \`userId\`)`,
      );
      expect(sqls[3]).toBe(
        `CREATE UNIQUE INDEX \`${UQ_ATT}\` ON \`${ATT}\` (\`activityId\`, \`userId\`)`,
      );
      expect(sqls.some((s) => /^(UPDATE|INSERT)\b/i.test(s))).toBe(false);
    });
  });

  describe('up — D5 report', () => {
    const LINE_REG = (n: number) =>
      `[AddUniqueActivityParticipants] registrations: ${n} duplicate row(s) deleted`;
    const LINE_ATT = (n: number) =>
      `[AddUniqueActivityParticipants] attendance_validations: ${n} duplicate row(s) deleted`;

    // Scenario: La migration rend compte des doublons supprimés
    it('logs 2 for registrations and 1 for attendance validations', async () => {
      await migration.up(
        buildQueryRunner({ affected: { [REG]: 2, [ATT]: 1 } }),
      );
      expect(logSpy.mock.calls).toEqual([[LINE_REG(2)], [LINE_ATT(1)]]);
    });

    // Scenario: Le compte rendu indique zéro sur une base sans doublon
    it('logs 0 for both tables when nothing was deleted', async () => {
      await migration.up(
        buildQueryRunner({ affected: { [REG]: 0, [ATT]: 0 } }),
      );
      expect(logSpy.mock.calls).toEqual([[LINE_REG(0)], [LINE_ATT(0)]]);
    });

    it('logs 0 when the driver result has no affected count (affected ?? 0)', async () => {
      await migration.up(buildQueryRunner({ affectedMissing: true }));
      expect(logSpy.mock.calls).toEqual([[LINE_REG(0)], [LINE_ATT(0)]]);
    });

    it('logs each table right after its own DELETE and before the indexes', async () => {
      await migration.up(
        buildQueryRunner({ affected: { [REG]: 2, [ATT]: 1 } }),
      );
      const q = query.mock.invocationCallOrder;
      const l = logSpy.mock.invocationCallOrder;
      // query[0]=DELETE reg < log[0] < query[1]=DELETE att < log[1] < query[2]=CREATE UNIQUE
      expect(q[0]).toBeLessThan(l[0]);
      expect(l[0]).toBeLessThan(q[1]);
      expect(q[1]).toBeLessThan(l[1]);
      expect(l[1]).toBeLessThan(q[2]);
    });

    // Scenario: La migration s'applique sur une base vierge
    it('on an empty database reports 0 / 0 then creates both unique indexes without error', async () => {
      await expect(
        migration.up(buildQueryRunner({ affected: { [REG]: 0, [ATT]: 0 } })),
      ).resolves.toBeUndefined();
      expect(logSpy.mock.calls).toEqual([[LINE_REG(0)], [LINE_ATT(0)]]);
      const sqls = calls().map((c) => c.sql);
      expect(sqls.filter((s) => /^CREATE UNIQUE INDEX/.test(s))).toHaveLength(
        2,
      );
    });
  });

  // Scenario: La base refuse tout doublon après la migration (C1 + C3)
  describe('unique constraints — entity metadata aligned with the migration (C3)', () => {
    const uniqueFor = (target: unknown, name: string) =>
      getMetadataArgsStorage().uniques.filter(
        (u) => u.target === target && u.name === name,
      );

    it.each([
      ['Registration', Registration, UQ_REG],
      ['AttendanceValidation', AttendanceValidation, UQ_ATT],
    ])('%s declares @Unique(%s) on activity + user', (_label, target, name) => {
      const uniques = uniqueFor(target, name);
      expect(uniques).toHaveLength(1);
      const columns = uniques[0].columns;
      expect(Array.isArray(columns)).toBe(true);
      expect([...(columns as string[])].sort()).toEqual(['activity', 'user']);
    });
  });

  describe('down', () => {
    const STATS_SQL_PARTS = [
      /information_schema\.STATISTICS/i,
      /TABLE_SCHEMA = DATABASE\(\)/i,
      /TABLE_NAME = \?/i,
      /COLUMN_NAME = 'activityId'/i,
      /SEQ_IN_INDEX = 1/i,
      /INDEX_NAME <> \?/i,
    ];

    it('when no other index covers activityId: recreates the FK index then drops the unique, attendance_validations first', async () => {
      await migration.down(
        buildQueryRunner({ statisticsRows: { [REG]: [], [ATT]: [] } }),
      );
      const cs = calls();
      expect(cs).toHaveLength(6);

      // attendance_validations
      for (const part of STATS_SQL_PARTS) expect(cs[0].sql).toMatch(part);
      expect(cs[0].params).toEqual([ATT, UQ_ATT]);
      expect(cs[1].sql).toBe(
        `CREATE INDEX \`IDX_${ATT}_activityId\` ON \`${ATT}\` (\`activityId\`)`,
      );
      expect(cs[2].sql).toBe(`DROP INDEX \`${UQ_ATT}\` ON \`${ATT}\``);

      // registrations
      for (const part of STATS_SQL_PARTS) expect(cs[3].sql).toMatch(part);
      expect(cs[3].params).toEqual([REG, UQ_REG]);
      expect(cs[4].sql).toBe(
        `CREATE INDEX \`IDX_${REG}_activityId\` ON \`${REG}\` (\`activityId\`)`,
      );
      expect(cs[5].sql).toBe(`DROP INDEX \`${UQ_REG}\` ON \`${REG}\``);
    });

    it('when another index already covers activityId: only drops the unique indexes', async () => {
      await migration.down(
        buildQueryRunner({
          statisticsRows: { [REG]: [{ 1: 1 }], [ATT]: [{ 1: 1 }] },
        }),
      );
      const cs = calls();
      expect(cs).toHaveLength(4);
      expect(cs[0].params).toEqual([ATT, UQ_ATT]);
      expect(cs[1].sql).toBe(`DROP INDEX \`${UQ_ATT}\` ON \`${ATT}\``);
      expect(cs[2].params).toEqual([REG, UQ_REG]);
      expect(cs[3].sql).toBe(`DROP INDEX \`${UQ_REG}\` ON \`${REG}\``);
      expect(cs.some((c) => /^CREATE INDEX/i.test(c.sql))).toBe(false);
    });

    it('decides per table (only the uncovered table gets its FK index recreated)', async () => {
      await migration.down(
        buildQueryRunner({ statisticsRows: { [REG]: [{ 1: 1 }], [ATT]: [] } }),
      );
      const creates = calls().filter((c) => /^CREATE INDEX/i.test(c.sql));
      expect(creates.map((c) => c.sql)).toEqual([
        `CREATE INDEX \`IDX_${ATT}_activityId\` ON \`${ATT}\` (\`activityId\`)`,
      ]);
    });

    it('never deletes data (§3: down only removes the constraints)', async () => {
      await migration.down(buildQueryRunner({}));
      expect(
        calls().some((c) => /^(DELETE|INSERT|UPDATE)\b/i.test(c.sql)),
      ).toBe(false);
    });
  });
});
