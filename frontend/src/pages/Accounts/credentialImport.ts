import type { AccountCredential } from '@/types/models';

export type ParsedCredentials = { entries: AccountCredential[]; invalid?: number };

/** Commas and newlines separate records. CSV quoting allows commas in a password. */
export function parseCredentials(text: string): ParsedCredentials {
  const entries: AccountCredential[] = [];
  const fields = /[ \t]*(?:"((?:[^"\r\n]|"")*)"[ \t]*|([^,"\r\n][^,\r\n]*))(?=,|$)/y;
  for (const line of text.split(/\r\n|[\r\n]/)) {
    let offset = 0;
    while (offset < line.length) {
      if (/[ ,\t]/.test(line[offset])) { offset++; continue; }
      fields.lastIndex = offset;
      const match = fields.exec(line);
      if (!match) return { entries: [], invalid: entries.length + 1 };
      const field = match[1] === undefined ? match[2] : match[1].replace(/""/g, '"');
      const colon = field.indexOf(':');
      const username = field.slice(0, colon).trim();
      const password = field.slice(colon + 1);
      if (colon <= 0 || !/^[a-zA-Z0-9_]{1,20}$/.test(username) || !password.length) {
        return { entries: [], invalid: entries.length + 1 };
      }
      entries.push({ username, password });
      offset = fields.lastIndex + 1;
    }
  }
  return { entries };
}

export function containsUserPass(input: string): boolean {
  return /(?:^|[,\r\n])[ \t]*"?[a-zA-Z0-9_]{1,20}[ \t]*:/.test(input);
}
