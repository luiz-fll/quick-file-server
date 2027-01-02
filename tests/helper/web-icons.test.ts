import { describe, expect, test } from 'bun:test';
import {
  getIconCategory,
  getIconKey,
  getIconMapping,
  getIconUrl,
  type IconCategory,
} from '../../helper/web/src/icons.ts';

describe('getIconCategory', () => {
  test('returns folder for directories', () => {
    expect(getIconCategory('anything', undefined, true)).toBe('folder');
    expect(getIconCategory('folder', 'inode/directory', true)).toBe('folder');
  });

  test('maps known image extensions to image category', () => {
    const imageExts = ['jpg', 'jpeg', 'png', 'gif', 'webp', 'svg', 'bmp', 'tiff', 'heic', 'avif'];
    for (const ext of imageExts) {
      expect(getIconCategory(`photo.${ext}`, undefined, false)).toBe('image');
      expect(getIconCategory(`PHOTO.${ext.toUpperCase()}`, undefined, false)).toBe('image');
    }
  });

  test('maps known audio extensions to audio category', () => {
    const audioExts = ['mp3', 'wav', 'flac', 'ogg', 'm4a', 'aac', 'opus'];
    for (const ext of audioExts) {
      expect(getIconCategory(`song.${ext}`, undefined, false)).toBe('audio');
    }
  });

  test('maps known video extensions to video category', () => {
    const videoExts = ['mp4', 'mkv', 'webm', 'avi', 'mov', 'm2ts', 'mts'];
    for (const ext of videoExts) {
      expect(getIconCategory(`clip.${ext}`, undefined, false)).toBe('video');
    }
  });

  test('maps pdf extension to pdf category', () => {
    expect(getIconCategory('document.pdf', undefined, false)).toBe('pdf');
  });

  test('maps archive extensions to archive category', () => {
    const archiveExts = ['zip', 'tar', 'gz', 'bz2', 'xz', '7z', 'rar', 'tgz'];
    for (const ext of archiveExts) {
      expect(getIconCategory(`archive.${ext}`, undefined, false)).toBe('archive');
    }
  });

  test('maps text extensions to text category', () => {
    const textExts = ['txt', 'md', 'log', 'csv', 'json', 'xml', 'yaml', 'yml'];
    for (const ext of textExts) {
      expect(getIconCategory(`file.${ext}`, undefined, false)).toBe('text');
    }
  });

  test('maps code extensions to code category', () => {
    const codeExts = [
      'js',
      'ts',
      'jsx',
      'tsx',
      'py',
      'rs',
      'go',
      'java',
      'c',
      'cpp',
      'html',
      'css',
      'sh',
    ];
    for (const ext of codeExts) {
      expect(getIconCategory(`script.${ext}`, undefined, false)).toBe('code');
    }
  });

  test('maps document extensions to document category', () => {
    const docExts = ['doc', 'docx', 'odt', 'rtf', 'tex'];
    for (const ext of docExts) {
      expect(getIconCategory(`doc.${ext}`, undefined, false)).toBe('document');
    }
  });

  test('maps spreadsheet extensions to spreadsheet category', () => {
    const sheetExts = ['xls', 'xlsx', 'ods'];
    for (const ext of sheetExts) {
      expect(getIconCategory(`sheet.${ext}`, undefined, false)).toBe('spreadsheet');
    }
  });

  test('maps presentation extensions to presentation category', () => {
    const presExts = ['ppt', 'pptx', 'odp'];
    for (const ext of presExts) {
      expect(getIconCategory(`slides.${ext}`, undefined, false)).toBe('presentation');
    }
  });

  test('maps font extensions to font category', () => {
    const fontExts = ['ttf', 'otf', 'woff', 'woff2'];
    for (const ext of fontExts) {
      expect(getIconCategory(`font.${ext}`, undefined, false)).toBe('font');
    }
  });

  test('falls back to MIME type when extension is unknown', () => {
    expect(getIconCategory('unknown.xyz', 'image/png', false)).toBe('image');
    expect(getIconCategory('unknown.xyz', 'audio/mpeg', false)).toBe('audio');
    expect(getIconCategory('unknown.xyz', 'video/mp4', false)).toBe('video');
    expect(getIconCategory('unknown.xyz', 'application/pdf', false)).toBe('pdf');
    expect(getIconCategory('unknown.xyz', 'application/zip', false)).toBe('archive');
    expect(getIconCategory('unknown.xyz', 'text/plain', false)).toBe('text');
    expect(getIconCategory('unknown.xyz', 'application/json', false)).toBe('text');
  });

  test('falls back to MIME type prefix for broader categories', () => {
    expect(getIconCategory('unknown', 'image/x-custom', false)).toBe('image');
    expect(getIconCategory('unknown', 'audio/x-custom', false)).toBe('audio');
    expect(getIconCategory('unknown', 'video/x-custom', false)).toBe('video');
    expect(getIconCategory('unknown', 'text/x-custom', false)).toBe('text');
    expect(getIconCategory('unknown', 'application/x-script', false)).toBe('code');
  });

  test('returns generic for completely unknown files', () => {
    expect(getIconCategory('unknown.xyz', undefined, false)).toBe('generic');
    expect(getIconCategory('unknown', 'application/octet-stream', false)).toBe('generic');
    expect(getIconCategory('noextension', undefined, false)).toBe('generic');
  });

  test('extension takes precedence over MIME type', () => {
    // A .jpg file with a text MIME should still be image
    expect(getIconCategory('photo.jpg', 'text/plain', false)).toBe('image');
    // A .py file with image MIME should still be code
    expect(getIconCategory('script.py', 'image/png', false)).toBe('code');
  });
});

describe('getIconKey', () => {
  test('returns correct icon key for each category', () => {
    const expectedKeys: Record<IconCategory, string> = {
      folder: 'folder',
      image: 'image-x-generic',
      audio: 'audio-x-generic',
      video: 'video-x-generic',
      pdf: 'application-pdf',
      archive: 'package-x-generic',
      text: 'text-x-generic',
      code: 'text-x-script',
      document: 'application-x-document',
      spreadsheet: 'application-x-spreadsheet',
      presentation: 'application-x-presentation',
      font: 'application-x-font-ttf',
      generic: 'text-x-generic',
    };

    for (const [category, expectedKey] of Object.entries(expectedKeys)) {
      expect(getIconKey(category as IconCategory)).toBe(expectedKey);
    }
  });

  test('falls back to generic for unknown category', () => {
    expect(getIconKey('unknown' as IconCategory)).toBe('text-x-generic');
  });
});

describe('getIconMapping', () => {
  test('returns category and icon key for a directory', () => {
    const mapping = getIconMapping('Documents', undefined, true);
    expect(mapping.category).toBe('folder');
    expect(mapping.iconKey).toBe('folder');
  });

  test('returns category and icon key for an image file', () => {
    const mapping = getIconMapping('photo.jpg', 'image/jpeg', false);
    expect(mapping.category).toBe('image');
    expect(mapping.iconKey).toBe('image-x-generic');
  });

  test('returns category and icon key for a generic file', () => {
    const mapping = getIconMapping('unknown.xyz', undefined, false);
    expect(mapping.category).toBe('generic');
    expect(mapping.iconKey).toBe('text-x-generic');
  });
});

describe('getIconUrl', () => {
  test('returns correct URL for a given icon key', () => {
    expect(getIconUrl('folder')).toBe('/_assets/icons/adwaita/folder.svg');
    expect(getIconUrl('image-x-generic')).toBe('/_assets/icons/adwaita/image-x-generic.svg');
    expect(getIconUrl('text-x-generic')).toBe('/_assets/icons/adwaita/text-x-generic.svg');
  });
});
