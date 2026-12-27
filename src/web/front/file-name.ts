/**
 * The name a visitor sees and downloads (D-298): the kind and the post's number, never the
 * member's own file name. Phones and programs put dates, models and people into those.
 */

const EXTENSIONS: Readonly<Record<string, string>> = {
  'image/jpeg': 'jpg',
  'image/png': 'png',
  'image/gif': 'gif',
  'image/webp': 'webp',
  'image/avif': 'avif',
  'image/tiff': 'tif',
  'video/mp4': 'mp4',
  'video/webm': 'webm',
  'video/quicktime': 'mov',
  'video/x-matroska': 'mkv',
  'video/x-msvideo': 'avi',
  'audio/mpeg': 'mp3',
  'audio/mp4': 'm4a',
  'audio/ogg': 'ogg',
  'audio/opus': 'opus',
  'audio/wav': 'wav',
  'application/pdf': 'pdf',
  'text/plain': 'txt',
};

export function publicFileName(type: string, messageId: number, mime: string | null): string {
  return `cinderella-${type}-${String(messageId)}.${EXTENSIONS[mime?.toLowerCase() ?? ''] ?? 'bin'}`;
}
