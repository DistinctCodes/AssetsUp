import {
  Controller,
  Get,
  Post,
  Param,
  Body,
  UseGuards,
  UseInterceptors,
  UploadedFile,
  BadRequestException,
  NotFoundException,
  StreamableFile,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import {
  ApiTags,
  ApiOperation,
  ApiBearerAuth,
  ApiConsumes,
  ApiResponse,
} from '@nestjs/swagger';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { GetUser } from '../auth/decorators/get-user.decorator';
import { StorageService } from '../storage/storage.service';
import { contentDisposition } from '../common/utils/filename';
import { CreateAssetDocumentDto } from './dto/create-asset-document.dto';
import { detectDocumentType } from './document-file-type';

const MAX_FILE_SIZE_BYTES = 10 * 1024 * 1024; // 10 MB

@ApiTags('assets')
@ApiBearerAuth('JWT-auth')
@Controller('assets/:id')
@UseGuards(JwtAuthGuard)
export class NotesDocsController {
  private notes = new Map<string, any[]>();
  private docs = new Map<string, any[]>();

  constructor(private readonly storage: StorageService) {}

  @Get('notes')
  @ApiOperation({ summary: 'Get asset notes' })
  @ApiResponse({ status: 200, description: 'List of notes' })
  getNotes(@Param('id') assetId: string) {
    return this.notes.get(assetId) || [];
  }

  @Post('notes')
  @ApiOperation({ summary: 'Add an asset note' })
  @ApiResponse({ status: 201, description: 'Note added' })
  addNote(
    @Param('id') assetId: string,
    @Body('content') content: string,
    @GetUser('id') userId: string,
  ) {
    const list = this.notes.get(assetId) || [];
    const note = {
      id: `n_${Date.now()}`,
      assetId,
      content,
      authorUserId: userId,
      createdAt: new Date(),
    };
    list.unshift(note);
    this.notes.set(assetId, list);
    return note;
  }

  @Get('documents')
  @ApiOperation({ summary: 'Get asset document attachments' })
  @ApiResponse({ status: 200, description: 'List of documents' })
  getDocuments(@Param('id') assetId: string) {
    return this.docs.get(assetId) || [];
  }

  @Post('documents')
  @UseInterceptors(
    FileInterceptor('file', { limits: { fileSize: MAX_FILE_SIZE_BYTES, files: 1 } }),
  )
  @ApiConsumes('multipart/form-data', 'application/json')
  @ApiOperation({ summary: 'Upload a document, or link one by https URL' })
  @ApiResponse({ status: 201, description: 'Document attached' })
  @ApiResponse({ status: 413, description: 'File larger than 10 MB' })
  async addDocument(
    @Param('id') assetId: string,
    @Body() dto: CreateAssetDocumentDto,
    @UploadedFile() file: Express.Multer.File | undefined,
    @GetUser('id') userId: string,
  ) {
    const title = dto.title || dto.name || file?.originalname;
    if (!title || (!file && !dto.fileUrl)) {
      throw new BadRequestException('Send a file, or a title and an https fileUrl');
    }

    const id = `d_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
    // Size and type come from the bytes, never from the request body.
    let stored: { storageKey?: string; fileType?: string; fileSizeBytes: number; fileUrl: string };
    if (file) {
      const mimeType = detectDocumentType(file.buffer, file.originalname);
      if (!mimeType) throw new BadRequestException('File type is not allowed');
      const saved = await this.storage.upload(file.buffer, {
        folder: 'asset-documents',
        filename: file.originalname,
        mimeType,
      });
      stored = {
        storageKey: saved.key,
        fileType: saved.mimeType,
        fileSizeBytes: saved.size,
        fileUrl: `/assets/${encodeURIComponent(assetId)}/documents/${id}/file`,
      };
    } else {
      stored = { fileUrl: dto.fileUrl, fileSizeBytes: 0 };
    }

    const list = this.docs.get(assetId) || [];
    const doc = {
      id,
      assetId,
      title,
      ...stored,
      uploadedByUserId: userId,
      createdAt: new Date(),
    };
    list.unshift(doc);
    this.docs.set(assetId, list);
    return doc;
  }

  @Get('documents/:documentId/file')
  @ApiOperation({ summary: 'Download an uploaded document' })
  downloadDocument(
    @Param('id') assetId: string,
    @Param('documentId') documentId: string,
  ) {
    const doc = this.docs.get(assetId)?.find((d) => d.id === documentId);
    if (!doc?.storageKey) throw new NotFoundException('Document not found');
    return new StreamableFile(this.storage.getStream(doc.storageKey), {
      type: doc.fileType,
      length: doc.fileSizeBytes,
      disposition: contentDisposition(doc.title),
    });
  }
}
