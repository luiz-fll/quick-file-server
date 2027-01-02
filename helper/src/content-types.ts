const ACTIVE_EXTENSIONS = new Set([
  'html',
  'htm',
  'xhtml',
  'svg',
  'svgz',
  'js',
  'mjs',
  'cjs',
  'xml',
  'xsl',
  'xslt',
]);

const MIME_BY_EXTENSION: Record<string, string> = {
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  png: 'image/png',
  gif: 'image/gif',
  webp: 'image/webp',
  avif: 'image/avif',
  bmp: 'image/bmp',
  ico: 'image/x-icon',
  tif: 'image/tiff',
  tiff: 'image/tiff',
  mp3: 'audio/mpeg',
  wav: 'audio/wav',
  ogg: 'audio/ogg',
  flac: 'audio/flac',
  aac: 'audio/aac',
  m4a: 'audio/mp4',
  mp4: 'video/mp4',
  webm: 'video/webm',
  ogv: 'video/ogg',
  mov: 'video/quicktime',
  mkv: 'video/x-matroska',
  pdf: 'application/pdf',
  txt: 'text/plain; charset=utf-8',
  md: 'text/markdown; charset=utf-8',
  markdown: 'text/markdown; charset=utf-8',
  csv: 'text/csv; charset=utf-8',
  json: 'application/json; charset=utf-8',
  log: 'text/plain; charset=utf-8',
  css: 'text/css; charset=utf-8',
  yaml: 'text/yaml; charset=utf-8',
  yml: 'text/yaml; charset=utf-8',
  xml: 'application/xml',
  html: 'text/html; charset=utf-8',
  htm: 'text/html; charset=utf-8',
  xhtml: 'application/xhtml+xml',
  svg: 'image/svg+xml',
  svgz: 'image/svg+xml',
  js: 'text/javascript',
  mjs: 'text/javascript',
  cjs: 'text/javascript',
  xsl: 'application/xslt+xml',
  xslt: 'application/xslt+xml',
};

export interface ClassifiedContent {
  contentType: string;
  inlineSafe: boolean;
}

export function classifyContent(name: string): ClassifiedContent {
  const ext = name.split('.').pop()?.toLowerCase() ?? '';
  const hasExt = name.includes('.') && ext !== name.toLowerCase();
  const extension = hasExt ? ext : '';
  const contentType = MIME_BY_EXTENSION[extension] ?? 'application/octet-stream';

  if (ACTIVE_EXTENSIONS.has(extension)) {
    return { contentType, inlineSafe: false };
  }

  const inlineSafe =
    contentType.startsWith('image/') && extension !== 'svg' && extension !== 'svgz'
      ? true
      : contentType.startsWith('audio/') ||
        contentType.startsWith('video/') ||
        contentType === 'application/pdf' ||
        contentType.startsWith('text/') ||
        contentType === 'application/json; charset=utf-8' ||
        contentType === 'application/json';

  // SVG already active; ensure unknown not safe
  if (contentType === 'application/octet-stream') {
    return { contentType, inlineSafe: false };
  }

  return { contentType, inlineSafe };
}
