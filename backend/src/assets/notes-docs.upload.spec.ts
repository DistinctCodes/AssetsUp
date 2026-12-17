import 'reflect-metadata';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { NotesDocsController } from './notes-docs.controller';
import { CreateAssetDocumentDto } from './dto/create-asset-document.dto';

describe('asset documents', () => {
  const storage = {
    upload: jest.fn(async (buf: Buffer, o) => ({
      key: 'k',
      size: buf.length,
      mimeType: o.mimeType,
    })),
  };
  const service = { addDocument: jest.fn(async (data) => data) };
  const controller = new NotesDocsController(
    service as never,
    storage as never,
  );
  const file = (content: string, originalname: string) =>
    ({
      buffer: Buffer.from(content),
      originalname,
      mimetype: 'application/pdf',
    }) as never;

  it.each([
    'javascript:alert(1)',
    'data:text/html,x',
    'http://example.com/a.pdf',
  ])('rejects %s', async (fileUrl) => {
    const errors = await validate(
      plainToInstance(CreateAssetDocumentDto, { title: 't', fileUrl }),
    );
    expect(errors.length).toBeGreaterThan(0);
  });

  it('stores the file and measures it on the server', async () => {
    const doc = await controller.addDocument(
      'a1',
      {},
      file('%PDF-1.7 x', 'w.pdf'),
      'u1',
    );

    expect(doc).toEqual(
      expect.objectContaining({
        fileType: 'application/pdf',
        fileSizeBytes: 10,
        uploadedByUserId: 'u1',
      }),
    );
  });

  it('rejects a file whose bytes are not an allowed type', async () => {
    await expect(
      controller.addDocument(
        'a1',
        {},
        file('<script></script>', 'w.pdf'),
        'u1',
      ),
    ).rejects.toThrow('not allowed');
  });
});
