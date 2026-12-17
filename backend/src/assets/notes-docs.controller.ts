import { Controller, Get, Post, Delete, Param, Body, UseGuards, BadRequestException } from '@nestjs/common';
import {
  ApiTags,
  ApiOperation,
  ApiBearerAuth,
  ApiResponse,
} from '@nestjs/swagger';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { GetUser } from '../auth/decorators/get-user.decorator';
import { Actor, NotesDocsService } from './notes-docs.service';

const ALLOWED_MIME_TYPES = new Set<string>([
  'application/pdf',
  'image/png',
  'image/jpeg',
  'image/gif',
  'image/webp',
  'text/plain',
  'text/csv',
  'application/msword',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  'application/vnd.ms-excel',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  'application/vnd.ms-powerpoint',
  'application/vnd.openxmlformats-officedocument.presentationml.presentation',
]);

const MAX_FILE_SIZE_BYTES = 10 * 1024 * 1024; // 10 MB

@ApiTags('assets')
@ApiBearerAuth('JWT-auth')
@Controller('assets/:id')
@UseGuards(JwtAuthGuard)
export class NotesDocsController {
  constructor(private readonly service: NotesDocsService) {}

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
  @ApiOperation({ summary: 'Attach a document to an asset' })
  @ApiResponse({ status: 201, description: 'Document attached' })
  addDocument(
    @Param('id') assetId: string,
    @Body()
    body: {
      title: string;
      fileUrl: string;
      fileType?: string;
      fileSizeBytes?: number;
    },
    @GetUser('id') userId: string,
  ) {
    if (!body.title || !body.fileUrl) {
      throw new BadRequestException('title and fileUrl are required');
    }
    if (body.fileType && !ALLOWED_MIME_TYPES.has(body.fileType)) {
      throw new BadRequestException(
        `File type "${body.fileType}" is not allowed`,
      );
    }
    if (
      body.fileSizeBytes != null &&
      body.fileSizeBytes > MAX_FILE_SIZE_BYTES
    ) {
      throw new BadRequestException('File exceeds the maximum allowed size of 10 MB');
    }

    return this.service.addDocument({
      assetId,
      title: body.title,
      fileUrl: body.fileUrl,
      fileType: body.fileType,
      fileSizeBytes: body.fileSizeBytes ?? 0,
      uploadedByUserId: userId,
    });
  }

  @Delete('documents/:documentId')
  @ApiOperation({ summary: 'Delete an asset document' })
  removeDocument(
    @Param('id') assetId: string,
    @Param('documentId') documentId: string,
    @GetUser() user: Actor,
  ) {
    return this.service.removeDocument(assetId, documentId, user);
  }
}
