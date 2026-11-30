import { QueryFailedError } from 'typeorm';
import {
  isUniqueViolation,
  MYSQL_DUPLICATE_ENTRY_CODE,
} from './unique-violation.util';

// US-002 · C2 — detection of a MySQL unique-index violation.
describe('isUniqueViolation (US-002 C2)', () => {
  const queryFailed = (code: string): QueryFailedError =>
    new QueryFailedError(
      'INSERT INTO `registrations` ...',
      [],
      Object.assign(new Error('driver error'), { code }),
    );

  it('exposes the MySQL duplicate-entry code', () => {
    expect(MYSQL_DUPLICATE_ENTRY_CODE).toBe('ER_DUP_ENTRY');
  });

  it('returns true for a QueryFailedError whose driver code is ER_DUP_ENTRY', () => {
    expect(isUniqueViolation(queryFailed('ER_DUP_ENTRY'))).toBe(true);
  });

  it('returns false for a QueryFailedError with another driver code (FK violation)', () => {
    expect(isUniqueViolation(queryFailed('ER_NO_REFERENCED_ROW_2'))).toBe(
      false,
    );
  });

  it('returns false for a QueryFailedError whose driver error has no code', () => {
    expect(
      isUniqueViolation(
        new QueryFailedError('INSERT ...', [], new Error('no code')),
      ),
    ).toBe(false);
  });

  it('returns false for a plain Error even if it carries ER_DUP_ENTRY', () => {
    expect(isUniqueViolation(new Error('Duplicate entry'))).toBe(false);
    expect(
      isUniqueViolation(
        Object.assign(new Error('Duplicate entry'), { code: 'ER_DUP_ENTRY' }),
      ),
    ).toBe(false);
  });

  it.each([undefined, null, 'ER_DUP_ENTRY', { code: 'ER_DUP_ENTRY' }])(
    'returns false for non-QueryFailedError value %p',
    (value) => {
      expect(isUniqueViolation(value)).toBe(false);
    },
  );
});
