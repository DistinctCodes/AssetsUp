import {
  Controller,
  Get,
  Post,
  Delete,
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
import { randomUUID } from 'crypto';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { GetUser } from '../auth/decorators/get-user.decorator';
import { StorageService } from '../storage/storage.service';
import { contentDisposition } from '../common/utils/filename';
import { CreateAssetDocumentDto } from './dto/create-asset-document.dto';
import { detectDocumentType } from './document-file-type';
import { Actor, NotesDocsService } from './notes-docs.service';

const MAX_FILE_SIZE_BYTES = 10 * 1024 * 1024; // 10 MB

@ApiTags('assets')
@ApiBearerAuth('JWT-auth')
@Controller('assets/:id')
@UseGuards(JwtAuthGuard)
export class NotesDocsController {
  constructor(
    private readonly service: NotesDocsService,
    private readonly storage: StorageService,
  ) {}

  @Get('notes')
  @ApiOperation({ summary: 'Get asset notes' })
  @ApiResponse({ status: 200, description: 'List of notes' })
  getNotes(@Param('id') assetId: string) {
    return this.service.listNotes(assetId);
  }

  @Post('notes')
  @ApiOperation({ summary: 'Add an asset note' })
  @ApiResponse({ status: 201, description: 'Note added' })
  addNote(
    @Param('id') assetId: string,
    @Body('content') content: string,
    @GetUser('id') userId: string,
  ) {
    if (!content?.trim()) throw new BadRequestException('content is required');
    return this.service.addNote(assetId, content, userId);
  }

  @Delete('notes/:noteId')
  @ApiOperation({ summary: 'Delete an asset note' })
  removeNote(
    @Param('id') assetId: string,
    @Param('noteId') noteId: string,
    @GetUser() user: Actor,
  ) {
    return this.service.removeNote(assetId, noteId, user);
  }

  @Get('documents')
  @ApiOperation({ summary: 'Get asset document attachments' })
  @ApiResponse({ status: 200, description: 'List of documents' })
  getDocuments(@Param('id') assetId: string) {
    return this.service.listDocuments(assetId);
  }

  @Post('documents')
  @UseInterceptors(
    FileInterceptor('file', {
      limits: { fileSize: MAX_FILE_SIZE_BYTES, files: 1 },
    }),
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
      throw new BadRequestException(
        'Send a file, or a title and an https fileUrl',
      );
    }

    const id = randomUUID();
    // Size and type come from the bytes, never from the request body.
    let stored: {
      storageKey?: string;
      fileType?: string;
      fileSizeBytes: number;
      fileUrl: string;
    };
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
      stored = { fileUrl: dto.fileUrl as string, fileSizeBytes: 0 };
    }

    return this.service.addDocument({
      id,
      assetId,
      title,
      ...stored,
      uploadedByUserId: userId,
    });
  }

  @Delete('documents/:documentId')
  @ApiOperation({ summary: 'Delete an asset document' })
  async removeDocument(
    @Param('id') assetId: string,
    @Param('documentId') documentId: string,
    @GetUser() user: Actor,
  ) {
    const doc = await this.service.removeDocument(assetId, documentId, user);
    if (doc.storageKey) {
      await this.storage.delete(doc.storageKey).catch(() => undefined);
    }
  }

  @Get('documents/:documentId/file')
  @ApiOperation({ summary: 'Download an uploaded document' })
  async downloadDocument(
    @Param('id') assetId: string,
    @Param('documentId') documentId: string,
  ) {
    const doc = await this.service.findDocument(assetId, documentId);
    if (!doc?.storageKey) throw new NotFoundException('Document not found');
    return new StreamableFile(this.storage.getStream(doc.storageKey), {
      type: doc.fileType,
      length: doc.fileSizeBytes,
      disposition: contentDisposition(doc.title),
    });
  }
}
