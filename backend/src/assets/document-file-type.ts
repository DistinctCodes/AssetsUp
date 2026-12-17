const startsWith = (buf: Buffer, bytes: number[], offset = 0) =>
  bytes.every((b, i) => buf[offset + i] === b);

const extension = (name: string) => name.toLowerCase().split('.').pop() ?? '';

const OFFICE = 'application/vnd.openxmlformats-officedocument.';
const ZIPPED: Record<string, [marker: string, mime: string]> = {
  docx: ['word/', `${OFFICE}wordprocessingml.document`],
  xlsx: ['xl/', `${OFFICE}spreadsheetml.sheet`],
  pptx: ['ppt/', `${OFFICE}presentationml.presentation`],
};
const LEGACY_OFFICE: Record<string, string> = {
  doc: 'application/msword',
  xls: 'application/vnd.ms-excel',
  ppt: 'application/vnd.ms-powerpoint',
};

/**
 * The MIME type read from the file's bytes, or `null` if it is not an allowed
 * type. The client's declared type is never consulted.
 */
export function detectDocumentType(
  buf: Buffer,
  filename: string,
): string | null {
  if (startsWith(buf, [0x25, 0x50, 0x44, 0x46, 0x2d])) return 'application/pdf';
  if (startsWith(buf, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))
    return 'image/png';
  if (startsWith(buf, [0xff, 0xd8, 0xff])) return 'image/jpeg';
  if (startsWith(buf, [0x47, 0x49, 0x46, 0x38])) return 'image/gif';
  if (
    startsWith(buf, [0x52, 0x49, 0x46, 0x46]) &&
    startsWith(buf, [0x57, 0x45, 0x42, 0x50], 8)
  ) {
    return 'image/webp';
  }
  const ext = extension(filename);
  if (startsWith(buf, [0x50, 0x4b, 0x03, 0x04])) {
    const zipped = ZIPPED[ext];
    return zipped && buf.includes(zipped[0]) ? zipped[1] : null;
  }
  if (startsWith(buf, [0xd0, 0xcf, 0x11, 0xe0]))
    return LEGACY_OFFICE[ext] ?? null;
  // Plain text: no NUL bytes, and only under a text extension.
  if ((ext === 'txt' || ext === 'csv') && !buf.includes(0)) {
    return ext === 'csv' ? 'text/csv' : 'text/plain';
  }
  return null;
}
