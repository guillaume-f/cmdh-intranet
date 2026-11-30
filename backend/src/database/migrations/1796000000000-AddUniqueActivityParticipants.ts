import { MigrationInterface, QueryRunner } from 'typeorm';

const LOG_PREFIX = '[AddUniqueActivityParticipants]';

export class AddUniqueActivityParticipants1796000000000 implements MigrationInterface {
  name = 'AddUniqueActivityParticipants1796000000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await this.deleteDuplicates(queryRunner, 'registrations', 'registeredAt');
    await this.deleteDuplicates(
      queryRunner,
      'attendance_validations',
      'validatedAt',
    );
    await queryRunner.query(
      'CREATE UNIQUE INDEX `UQ_registrations_activityId_userId` ON `registrations` (`activityId`, `userId`)',
    );
    await queryRunner.query(
      'CREATE UNIQUE INDEX `UQ_attendance_validations_activityId_userId` ON `attendance_validations` (`activityId`, `userId`)',
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await this.dropUniqueIndex(queryRunner, 'attendance_validations');
    await this.dropUniqueIndex(queryRunner, 'registrations');
  }

  /**
   * Keeps, per (activityId, userId), the row with the latest `dateColumn`
   * (ties: greatest id) and deletes the others. Rows with a NULL key are kept.
   */
  private async deleteDuplicates(
    queryRunner: QueryRunner,
    table: string,
    dateColumn: string,
  ): Promise<void> {
    const result = await queryRunner.query(
      `DELETE r_old FROM \`${table}\` r_old
       INNER JOIN \`${table}\` r_new
         ON r_new.\`activityId\` = r_old.\`activityId\`
        AND r_new.\`userId\` = r_old.\`userId\`
        AND (r_new.\`${dateColumn}\` > r_old.\`${dateColumn}\`
             OR (r_new.\`${dateColumn}\` = r_old.\`${dateColumn}\` AND r_new.\`id\` > r_old.\`id\`))`,
      undefined,
      true,
    );
    console.log(
      `${LOG_PREFIX} ${table}: ${result.affected ?? 0} duplicate row(s) deleted`,
    );
  }

  /**
   * MySQL may have dropped the implicit FK index on `activityId` once the
   * composite unique index covered it; recreate one before dropping the
   * unique index, otherwise DROP INDEX fails (error 1553).
   */
  private async dropUniqueIndex(
    queryRunner: QueryRunner,
    table: string,
  ): Promise<void> {
    const uniqueIndex = `UQ_${table}_activityId_userId`;
    const otherActivityIndexes = (await queryRunner.query(
      `SELECT 1 FROM information_schema.STATISTICS
       WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = ? AND COLUMN_NAME = 'activityId'
         AND SEQ_IN_INDEX = 1 AND INDEX_NAME <> ? LIMIT 1`,
      [table, uniqueIndex],
    )) as unknown[];

    if (otherActivityIndexes.length === 0) {
      await queryRunner.query(
        `CREATE INDEX \`IDX_${table}_activityId\` ON \`${table}\` (\`activityId\`)`,
      );
    }
    await queryRunner.query(`DROP INDEX \`${uniqueIndex}\` ON \`${table}\``);
  }
}
