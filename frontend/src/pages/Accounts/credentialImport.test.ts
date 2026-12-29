import { describe, expect, it } from 'vitest';
import { parseCredentials } from './credentialImport';

describe('local User:Pass format', () => {
  it('accepts mixed separators, ignores blank entries and preserves password punctuation and spaces', () => {
    expect(parseCredentials(' One: pwd:1 ,\r\n\nTwo:p@ss,,\rThree:x')).toEqual({ entries: [
      { username: 'One', password: ' pwd:1 ' }, { username: 'Two', password: 'p@ss' },
      { username: 'Three', password: 'x' },
    ] });
  });
  it('accepts a comma or double quote inside a quoted pair', () => {
    expect(parseCredentials('"One:abc,d""ef", Two:two').entries[0]).toEqual({
      username: 'One', password: 'abc,d"ef',
    });
  });
  it.each(['One:pwd,Broken', 'One:pwd\nTwo:', 'One:pwd,"Two:unterminated'])(
    'returns only a position when a record is malformed', raw => {
      expect(parseCredentials(raw)).toEqual({ entries: [], invalid: 2 });
    },
  );
});
