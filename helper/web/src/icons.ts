/**
 * Maps file extensions, MIME types, and categories to bundled Adwaita icon keys.
 * Pure logic with no DOM or environment dependencies.
 */

export type IconCategory =
  | 'folder'
  | 'image'
  | 'audio'
  | 'video'
  | 'pdf'
  | 'archive'
  | 'text'
  | 'code'
  | 'document'
  | 'spreadsheet'
  | 'presentation'
  | 'font'
  | 'generic';

export interface IconMapping {
  category: IconCategory;
  iconKey: string;
}

/**
 * Extension to category mapping.
 * Keys are lowercase extensions without the leading dot.
 */
const EXTENSION_CATEGORY: Record<string, IconCategory> = {
  // Images
  jpg: 'image',
  jpeg: 'image',
  png: 'image',
  gif: 'image',
  webp: 'image',
  bmp: 'image',
  tiff: 'image',
  tif: 'image',
  svg: 'image',
  svgz: 'image',
  ico: 'image',
  heic: 'image',
  heif: 'image',
  avif: 'image',
  jxl: 'image',
  raw: 'image',
  cr2: 'image',
  nef: 'image',
  arw: 'image',
  dng: 'image',

  // Audio
  mp3: 'audio',
  wav: 'audio',
  flac: 'audio',
  ogg: 'audio',
  m4a: 'audio',
  aac: 'audio',
  opus: 'audio',
  wma: 'audio',
  aiff: 'audio',
  aif: 'audio',

  // Video
  mp4: 'video',
  mkv: 'video',
  webm: 'video',
  avi: 'video',
  mov: 'video',
  m4v: 'video',
  mpg: 'video',
  mpeg: 'video',
  '3gp': 'video',
  ogv: 'video',
  m2ts: 'video',
  mts: 'video',

  // PDF
  pdf: 'pdf',

  // Archives
  zip: 'archive',
  tar: 'archive',
  gz: 'archive',
  bz2: 'archive',
  xz: 'archive',
  '7z': 'archive',
  rar: 'archive',
  zst: 'archive',
  tgz: 'archive',
  tbz2: 'archive',
  txz: 'archive',

  // Text
  txt: 'text',
  md: 'text',
  rst: 'text',
  log: 'text',
  csv: 'text',
  json: 'text',
  xml: 'text',
  yaml: 'text',
  yml: 'text',
  toml: 'text',
  ini: 'text',
  cfg: 'text',
  conf: 'text',

  // Code
  js: 'code',
  ts: 'code',
  jsx: 'code',
  tsx: 'code',
  html: 'code',
  htm: 'code',
  css: 'code',
  scss: 'code',
  sass: 'code',
  less: 'code',
  py: 'code',
  rs: 'code',
  go: 'code',
  java: 'code',
  c: 'code',
  cpp: 'code',
  cc: 'code',
  cxx: 'code',
  h: 'code',
  hpp: 'code',
  cs: 'code',
  php: 'code',
  rb: 'code',
  pl: 'code',
  sh: 'code',
  bash: 'code',
  zsh: 'code',
  fish: 'code',
  ps1: 'code',
  bat: 'code',
  cmd: 'code',
  sql: 'code',
  lua: 'code',
  r: 'code',
  swift: 'code',
  kt: 'code',
  kts: 'code',
  dart: 'code',
  ex: 'code',
  exs: 'code',
  elm: 'code',
  clj: 'code',
  cljs: 'code',
  hs: 'code',
  ml: 'code',
  fs: 'code',
  nim: 'code',
  zig: 'code',
  v: 'code',
  sol: 'code',
  vue: 'code',
  svelte: 'code',
  graphql: 'code',
  gql: 'code',
  proto: 'code',
  dockerfile: 'code',
  makefile: 'code',
  cmake: 'code',
  gradle: 'code',

  // Documents
  doc: 'document',
  docx: 'document',
  odt: 'document',
  rtf: 'document',
  tex: 'document',
  latex: 'document',

  // Spreadsheets
  xls: 'spreadsheet',
  xlsx: 'spreadsheet',
  ods: 'spreadsheet',
  numbers: 'spreadsheet',

  // Presentations
  ppt: 'presentation',
  pptx: 'presentation',
  odp: 'presentation',
  key: 'presentation',

  // Fonts
  ttf: 'font',
  otf: 'font',
  woff: 'font',
  woff2: 'font',
  eot: 'font',
};

/**
 * MIME type to category mapping for when extension is not available or ambiguous.
 * Keys are lowercase MIME types.
 */
const MIME_CATEGORY: Record<string, IconCategory> = {
  'inode/directory': 'folder',

  // Images
  'image/jpeg': 'image',
  'image/png': 'image',
  'image/gif': 'image',
  'image/webp': 'image',
  'image/bmp': 'image',
  'image/tiff': 'image',
  'image/svg+xml': 'image',
  'image/vnd.microsoft.icon': 'image',
  'image/heic': 'image',
  'image/heif': 'image',
  'image/avif': 'image',
  'image/jxl': 'image',

  // Audio
  'audio/mpeg': 'audio',
  'audio/wav': 'audio',
  'audio/flac': 'audio',
  'audio/ogg': 'audio',
  'audio/mp4': 'audio',
  'audio/aac': 'audio',
  'audio/opus': 'audio',
  'audio/x-ms-wma': 'audio',
  'audio/aiff': 'audio',
  'audio/x-aiff': 'audio',

  // Video
  'video/mp4': 'video',
  'video/x-matroska': 'video',
  'video/webm': 'video',
  'video/x-msvideo': 'video',
  'video/quicktime': 'video',
  'video/mpeg': 'video',
  'video/3gpp': 'video',
  'video/ogg': 'video',
  'video/vnd.mpegurl': 'video',

  // PDF
  'application/pdf': 'pdf',

  // Archives
  'application/zip': 'archive',
  'application/x-tar': 'archive',
  'application/gzip': 'archive',
  'application/x-bzip2': 'archive',
  'application/x-xz': 'archive',
  'application/x-7z-compressed': 'archive',
  'application/vnd.rar': 'archive',
  'application/zstd': 'archive',

  // Text
  'text/plain': 'text',
  'text/markdown': 'text',
  'text/csv': 'text',
  'text/xml': 'text',
  'text/yaml': 'text',
  'application/json': 'text',
  'application/xml': 'text',
  'application/x-yaml': 'text',
  'application/toml': 'text',

  // Code
  'text/html': 'code',
  'text/css': 'code',
  'text/javascript': 'code',
  'application/javascript': 'code',
  'application/typescript': 'code',
  'application/x-httpd-php': 'code',
  'application/x-python-code': 'code',
  'application/x-shellscript': 'code',
  'application/sql': 'code',

  // Documents
  'application/msword': 'document',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document': 'document',
  'application/vnd.oasis.opendocument.text': 'document',
  'application/rtf': 'document',
  'application/x-tex': 'document',
  'application/x-latex': 'document',

  // Spreadsheets
  'application/vnd.ms-excel': 'spreadsheet',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet': 'spreadsheet',
  'application/vnd.oasis.opendocument.spreadsheet': 'spreadsheet',
  'application/x-iwork-numbers-sffnumbers': 'spreadsheet',

  // Presentations
  'application/vnd.ms-powerpoint': 'presentation',
  'application/vnd.openxmlformats-officedocument.presentationml.presentation': 'presentation',
  'application/vnd.oasis.opendocument.presentation': 'presentation',
  'application/x-iwork-keynote-sffkey': 'presentation',

  // Fonts
  'font/ttf': 'font',
  'font/otf': 'font',
  'font/woff': 'font',
  'font/woff2': 'font',
  'application/font-woff': 'font',
  'application/font-woff2': 'font',
};

/**
 * Category to Adwaita icon key mapping.
 * These are the icon names used by the bundled Adwaita icons.
 */
const CATEGORY_ICON_KEY: Record<IconCategory, string> = {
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

/**
 * Determines the icon category for a file based on its name, MIME type, and whether it's a directory.
 */
export function getIconCategory(
  name: string,
  mimeType: string | undefined,
  isDirectory: boolean,
): IconCategory {
  if (isDirectory) {
    return 'folder';
  }

  // Try extension first (more specific)
  const extension = name.split('.').pop()?.toLowerCase();
  if (extension && EXTENSION_CATEGORY[extension]) {
    return EXTENSION_CATEGORY[extension];
  }

  // Fall back to MIME type
  if (mimeType) {
    const normalizedMime = mimeType.toLowerCase();
    if (MIME_CATEGORY[normalizedMime]) {
      return MIME_CATEGORY[normalizedMime];
    }

    // Check MIME type prefixes for broader categories
    if (normalizedMime.startsWith('image/')) return 'image';
    if (normalizedMime.startsWith('audio/')) return 'audio';
    if (normalizedMime.startsWith('video/')) return 'video';
    if (normalizedMime.startsWith('text/')) return 'text';
    if (normalizedMime.startsWith('application/')) {
      if (
        normalizedMime.includes('script') ||
        normalizedMime.includes('javascript') ||
        normalizedMime.includes('typescript') ||
        normalizedMime.includes('json') ||
        normalizedMime.includes('xml')
      ) {
        return 'code';
      }
    }
  }

  return 'generic';
}

/**
 * Gets the bundled Adwaita icon key for a given category.
 */
export function getIconKey(category: IconCategory): string {
  return CATEGORY_ICON_KEY[category] ?? CATEGORY_ICON_KEY.generic;
}

/**
 * Gets the full icon mapping (category + icon key) for a file.
 */
export function getIconMapping(
  name: string,
  mimeType: string | undefined,
  isDirectory: boolean,
): IconMapping {
  const category = getIconCategory(name, mimeType, isDirectory);
  return {
    category,
    iconKey: getIconKey(category),
  };
}

/**
 * Gets the public URL for a bundled icon by its key.
 * Icons are served from the helper's static asset namespace.
 */
export function getIconUrl(iconKey: string): string {
  return `/_assets/icons/adwaita/${iconKey}.svg`;
}
