'use strict';

// Rules of the files offered on tiles (lib/file-types.js), the cutting into
// pieces and the encryption of these pieces. No database needed.
// Run: node --test backend/test/*.test.js

const test = require('node:test');
const assert = require('node:assert/strict');
const { Readable } = require('node:stream');

process.env.APP_SECRET_KEY = process.env.APP_SECRET_KEY || 'k'.repeat(64);

const t = require('../src/lib/file-types');
const { fileKey, encryptBytes, decryptBytes } = require('../src/lib/crypto');
const { pieces, CHUNK } = require('../src/lib/files');

test('extensions: typed in any form, blocked types reported', () => {
  assert.deepEqual(t.parseExtensions('.RDP, pdf;  ica\n*.docx pdf'), { extensions: ['rdp', 'pdf', 'ica', 'docx'], blocked: [], invalid: [] });
  assert.deepEqual(t.parseExtensions('pdf .EXE Html').blocked, ['exe', 'html']);
  assert.deepEqual(t.parseExtensions('pdf ../x').invalid, ['./x']);
  for (const ext of t.DEFAULT_EXTENSIONS) assert.equal(t.BLOCKED.has(ext), false, ext);
});

test('names: no folder, no hidden character, no trailing dot', () => {
  assert.equal(t.cleanName('C:\\Users\\me\\srv.rdp'), 'srv.rdp');
  assert.equal(t.cleanName('../../etc/passwd'), 'passwd');
  assert.equal(t.cleanName('a.exe. . '), 'a.exe');
  assert.equal(t.cleanName('cod\u202Efdp.exe'), 'codfdp.exe');
  assert.equal(t.cleanName('a\r\nSet-Cookie: x.pdf'), 'aSet-Cookie_ x.pdf');
  assert.equal(t.cleanName('Accès été.pdf'), 'Accès été.pdf');
  assert.equal(t.cleanName('...'), '');
  assert.equal(t.cleanName(' .\u00A0a b.pdf\t. '), 'a b.pdf');
  // A name made to be slow (it took seconds with a regular expression)
  const start = process.hrtime.bigint();
  assert.equal(t.cleanName(`a${' '.repeat(200_000)}b`).length, 150);
  assert.ok(Number(process.hrtime.bigint() - start) / 1e6 < 1000);
  const long = t.cleanName(`${'x'.repeat(400)}.pdf`);
  assert.equal(long.length, 150);
  assert.equal(t.extensionOf(long), 'pdf');
  assert.equal(t.extensionOf('.rdp'), '');
});

test('a renamed program is recognised', () => {
  assert.ok(t.looksLikeProgram(Buffer.from('MZ\x90\x00')));
  assert.ok(t.looksLikeProgram(Buffer.from([0x7f, 0x45, 0x4c, 0x46])));
  assert.ok(t.looksLikeProgram(Buffer.from('#!/bin/sh')));
  assert.equal(t.looksLikeProgram(Buffer.from('%PDF-1.7')), false);
  assert.equal(t.looksLikeProgram(Buffer.from('a')), false);
});

test('saved passwords: RDP in UTF-8 and UTF-16, ICA; an empty one is not reported', () => {
  const rdp = 'full address:s:srv\r\npassword 51:b:01000000D08C\r\n';
  assert.ok(t.hasSavedPassword('a.rdp', Buffer.from(rdp)));
  assert.ok(t.hasSavedPassword('a.RDP', Buffer.from(`\uFEFF${rdp}`, 'utf16le')));
  assert.equal(t.hasSavedPassword('a.rdp', Buffer.from('full address:s:srv\r\nprompt for credentials:i:1\r\n')), false);
  assert.ok(t.hasSavedPassword('a.ica', Buffer.from('[App]\r\nClearPassword=secret\r\n')));
  assert.equal(t.hasSavedPassword('a.ica', Buffer.from('[App]\r\nClearPassword=\r\nUser=x\r\n')), false);
  assert.equal(t.hasSavedPassword('a.pdf', Buffer.from(rdp)), false);
});

test('pieces: exact size, whatever the size of the packets', async () => {
  const content = Buffer.alloc(CHUNK * 2 + 10, 7);
  const packets = [];
  for (let i = 0; i < content.length; i += 70_001) packets.push(content.subarray(i, i + 70_001));
  const got = [];
  for await (const p of pieces(Readable.from(packets))) got.push(p);
  assert.deepEqual(got.map((p) => p.length), [CHUNK, CHUNK, 10]);
  assert.ok(Buffer.concat(got).equals(content));
  const exact = [];
  for await (const p of pieces(Readable.from([Buffer.alloc(CHUNK)]))) exact.push(p.length);
  assert.deepEqual(exact, [CHUNK]);
});

test('encrypted pieces cannot be read from another file or another position', () => {
  const key = fileKey('a'.repeat(32));
  const stored = encryptBytes(key, Buffer.from('content'), '0:last');
  assert.equal(stored.includes('content'), false);
  assert.equal(decryptBytes(key, stored, '0:last').toString(), 'content');
  assert.throws(() => decryptBytes(key, stored, '1:last'));
  assert.throws(() => decryptBytes(key, stored, '0:more'));
  assert.throws(() => decryptBytes(fileKey('b'.repeat(32)), stored, '0:last'));
});
