'use strict';

// Which files may be offered to download on a tile. No database here: pure
// functions, tested in test/file-types.test.js.
//
// Two lists:
// - the accepted extensions, chosen by the administrators (setting
//   file_extensions). Connection files and PDF by default;
// - BLOCKED, always refused, even if an administrator adds them: programs,
//   scripts, and files that run something when opened. The portal must not
//   become a way to hand malware to everyone if an administrator account is
//   stolen. To block another type, add it here.

const DEFAULT_EXTENSIONS = ['rdp', 'ica', 'jnlp', 'vnc', 'remmina', 'pdf'];
const MAX_EXTENSIONS = 50;

const BLOCKED = new Set([
  // Windows programs, installers, libraries
  'exe', 'com', 'scr', 'pif', 'cpl', 'dll', 'ocx', 'sys', 'drv', 'msi', 'msp', 'mst', 'msix', 'msixbundle',
  'appx', 'appxbundle', 'appinstaller', 'application', 'gadget', 'xll', 'wll',
  // Windows scripts and settings
  'bat', 'cmd', 'ps1', 'ps1xml', 'psm1', 'psd1', 'psc1', 'vb', 'vbs', 'vbe', 'js', 'jse', 'mjs', 'cjs', 'ws', 'wsf',
  'wsh', 'wsc', 'sct', 'hta', 'msc', 'reg', 'inf', 'chm', 'hlp', 'lnk', 'url', 'website', 'scf', 'library-ms',
  'search-ms', 'searchconnector-ms', 'settingcontent-ms', 'theme', 'themepack', 'diagcab',
  // Disk images: open like a folder, and hide the origin of what they contain
  'iso', 'img', 'vhd', 'vhdx',
  // Linux, macOS, Android, Java programs and scripts
  'sh', 'bash', 'zsh', 'csh', 'ksh', 'fish', 'run', 'bin', 'elf', 'so', 'deb', 'rpm', 'appimage', 'flatpakref',
  'desktop', 'app', 'command', 'dmg', 'pkg', 'mpkg', 'dylib', 'apk', 'aab', 'ipa', 'jar', 'war', 'class',
  'py', 'pyw', 'pyc', 'pyz', 'pl', 'rb', 'php',
  // Pages: run scripts when opened in a browser
  'html', 'htm', 'xhtml', 'xht', 'shtml', 'mht', 'mhtml', 'svg', 'svgz', 'swf',
  // Office files with macros
  'docm', 'dotm', 'xlsm', 'xltm', 'xlam', 'xlsb', 'pptm', 'potm', 'ppam', 'ppsm', 'sldm', 'one',
]);

const extensionOf = (name) => {
  const dot = String(name).lastIndexOf('.');
  return dot > 0 ? String(name).slice(dot + 1).toLowerCase() : '';
};

// What the administrator typed (".RDP, pdf ica") → { extensions, blocked, invalid }
function parseExtensions(value) {
  const words = (Array.isArray(value) ? value.map(String) : String(value ?? '').split(/[\s,;]+/))
    .map((w) => w.trim().toLowerCase().replace(/^\*?\./, '')).filter(Boolean);
  const unique = [...new Set(words)];
  const invalid = unique.filter((w) => !/^[a-z0-9][a-z0-9_-]{0,19}$/.test(w));
  const blocked = unique.filter((w) => BLOCKED.has(w));
  return { extensions: unique.filter((w) => !invalid.includes(w) && !blocked.includes(w)), blocked, invalid };
}

// Without a regular expression: /[\s.]+$/ takes a time that grows with the
// square of the length on a name full of spaces
const isEdge = (char) => char === '.' || char.trim() === '';
function trimEdges(text) {
  let start = 0;
  let end = text.length;
  while (start < end && isEdge(text[start])) start += 1;
  while (end > start && isEdge(text[end - 1])) end -= 1;
  return text.slice(start, end);
}

// The name users will see and save. Returns '' when nothing usable is left.
// Removed: folders, characters Windows refuses, control characters, and the
// invisible ones that change the reading direction ("cod<U+202E>fdp.exe"
// is displayed "codexe.pdf"). Spaces and dots at the end too: Windows drops them,
// so "a.exe. " would be saved as "a.exe".
function cleanName(raw) {
  const name = trimEdges(String(raw ?? '').normalize('NFC')
    .split(/[\\/]/).pop()
    .replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu, '')
    .replace(/[<>:"|?*]/g, '_'));
  if (name.length <= 150) return name;
  const ext = extensionOf(name);
  return ext ? `${name.slice(0, 149 - ext.length).trimEnd()}.${ext}` : name.slice(0, 150);
}

// A program renamed to an accepted extension: recognised by its first bytes
function looksLikeProgram(head) {
  const hex = head.subarray(0, 4).toString('hex');
  return hex.startsWith('4d5a')                    // MZ: Windows
    || hex === '7f454c46'                          // ELF: Linux
    || ['feedface', 'feedfacf', 'cefaedfe', 'cffaedfe', 'cafebabe'].includes(hex)   // macOS, Java class
    || hex.startsWith('2321');                     // #!: script
}

// Saved passwords, per type of connection file. Everyone who may download the
// file would receive them: the administrator is warned.
const PASSWORD_LINES = {
  rdp: /^[ \t]*(?:gateway)?password[ \t]+51:b:[ \t]*\S/im,
  ica: /^[ \t]*(?:clear)?password[ \t]*=[ \t]*\S/im,
  vnc: /^[ \t]*(?:proxy)?password[ \t]*=[ \t]*\S/im,
  remmina: /^[ \t]*(?:ssh_tunnel_)?(?:password|passphrase)[ \t]*=[ \t]*[^\s.]/im,
};

function hasSavedPassword(name, head) {
  const pattern = PASSWORD_LINES[extensionOf(name)];
  if (!pattern) return false;
  // Windows writes .rdp files in UTF-16
  const utf16 = head[0] === 0xff && head[1] === 0xfe;
  return pattern.test(head.toString(utf16 ? 'utf16le' : 'utf8').replace(/^\uFEFF/, ''));
}

module.exports = {
  DEFAULT_EXTENSIONS, MAX_EXTENSIONS, BLOCKED,
  extensionOf, parseExtensions, cleanName, looksLikeProgram, hasSavedPassword,
};
