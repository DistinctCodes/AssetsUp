import { NotesDocsService } from './notes-docs.service';

function fakeRepo() {
  const rows: any[] = [];
  return {
    create: jest.fn((d) => d),
    save: jest.fn(async (d) => {
      const row = { id: `r${rows.length + 1}`, ...d };
      rows.push(row);
      return row;
    }),
    find: jest.fn(async ({ where }) =>
      rows.filter((r) => r.assetId === where.assetId),
    ),
    findOne: jest.fn(
      async ({ where }) => rows.find((r) => r.id === where.id) ?? null,
    ),
    delete: jest.fn(),
  };
}

describe('NotesDocsService', () => {
  it('creates and lists notes and documents per asset', async () => {
    const service = new NotesDocsService(
      fakeRepo() as never,
      fakeRepo() as never,
    );

    await service.addNote('a1', 'Needs a battery', 'u1');
    await service.addDocument({
      assetId: 'a1',
      title: 'Warranty',
      uploadedByUserId: 'u1',
    });

    expect(await service.listNotes('a1')).toHaveLength(1);
    expect(await service.listDocuments('a1')).toHaveLength(1);
    expect(await service.listNotes('a2')).toHaveLength(0);
  });

  it('lets only the author or a manager delete', async () => {
    const notes = fakeRepo();
    const service = new NotesDocsService(notes as never, fakeRepo() as never);
    const note = await service.addNote('a1', 'x', 'u1');

    await expect(
      service.removeNote('a1', note.id, { id: 'u2', role: 'EMPLOYEE' }),
    ).rejects.toThrow('Only the author');
    await service.removeNote('a1', note.id, { id: 'u1' });
    expect(notes.delete).toHaveBeenCalledWith(note.id);
  });
});
