import { describe, expect, it } from 'vitest';
import { getPasswordStrength, isValidEmail, isValidPkMobile } from '@/utils/validation';

describe('validation utils', () => {
  it('validates emails', () => {
    expect(isValidEmail('ahmed.khan@gmail.com')).toBe(true);
    expect(isValidEmail('ahmed@')).toBe(false);
    expect(isValidEmail('not an email')).toBe(false);
  });

  it('validates Pakistani mobile numbers in common formats', () => {
    expect(isValidPkMobile('0300 1234567')).toBe(true);
    expect(isValidPkMobile('+92 300 1234567')).toBe(true);
    expect(isValidPkMobile('0300-1234567')).toBe(true);
    expect(isValidPkMobile('0200 1234567')).toBe(false);
    expect(isValidPkMobile('0300123')).toBe(false);
  });

  it('scores password strength', () => {
    expect(getPasswordStrength('').score).toBe(0);
    expect(getPasswordStrength('abc').score).toBeLessThanOrEqual(1);
    expect(getPasswordStrength('Matchify2026!').label).toBe('Strong');
  });
});
