import {
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { FindOptionsWhere, Repository } from 'typeorm';
import { AssetNote } from './entities/asset-note.entity';
import { AssetDocument } from './entities/asset-document.entity';

export interface Actor {
  id: string;
  role?: string;
}

@Injectable()
export class NotesDocsService {
  constructor(
    @InjectRepository(AssetNote)
    private readonly notes: Repository<AssetNote>,
    @InjectRepository(AssetDocument)
    private readonly documents: Repository<AssetDocument>,
  ) {}

  listNotes(assetId: string) {
    return this.notes.find({
      where: { assetId },
      order: { createdAt: 'DESC' },
    });
  }

  addNote(assetId: string, content: string, authorUserId: string) {
    return this.notes.save(
      this.notes.create({ assetId, content, authorUserId }),
    );
  }

  listDocuments(assetId: string) {
    return this.documents.find({
      where: { assetId },
      order: { createdAt: 'DESC' },
    });
  }

  findDocument(assetId: string, id: string) {
    return this.documents.findOne({
      where: { id, assetId } as FindOptionsWhere<AssetDocument>,
    });
  }

  addDocument(data: Partial<AssetDocument>) {
    return this.documents.save(this.documents.create(data));
  }

  async removeNote(assetId: string, id: string, actor: Actor) {
    const note = await this.notes.findOne({
      where: { id, assetId } as FindOptionsWhere<AssetNote>,
    });
    if (!note) throw new NotFoundException('Note not found');
    this.assertMayDelete(note.authorUserId, actor);
    await this.notes.delete(id);
  }

  async removeDocument(assetId: string, id: string, actor: Actor) {
    const doc = await this.findDocument(assetId, id);
    if (!doc) throw new NotFoundException('Document not found');
    this.assertMayDelete(doc.uploadedByUserId, actor);
    await this.documents.delete(id);
    return doc;
  }

  private assertMayDelete(ownerId: string, actor: Actor) {
    if (
      ownerId === actor.id ||
      actor.role === 'ADMIN' ||
      actor.role === 'MANAGER'
    ) {
      return;
    }
    throw new ForbiddenException(
      'Only the author, a manager or an admin may delete this',
    );
  }
}
