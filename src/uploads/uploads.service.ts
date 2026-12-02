import {
  BadRequestException,
  Injectable,
  PayloadTooLargeException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { randomUUID } from 'node:crypto';
import { mkdir, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';

const MIME_EXTENSIONS: Record<string, string> = {
  'image/jpeg': '.jpg',
  'image/png': '.png',
  'image/webp': '.webp',
  'image/gif': '.gif',
  'image/avif': '.avif',
  'video/mp4': '.mp4',
  'video/webm': '.webm',
  'video/quicktime': '.mov',
  'application/pdf': '.pdf',
  'text/plain': '.txt',
  'text/csv': '.csv',
  'application/msword': '.doc',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document': '.docx',
};

const MIME_KIND: Record<string, 'image' | 'video' | 'document'> = {
  'image/jpeg': 'image',
  'image/png': 'image',
  'image/webp': 'image',
  'image/gif': 'image',
  'image/avif': 'image',
  'video/mp4': 'video',
  'video/webm': 'video',
  'video/quicktime': 'video',
  'application/pdf': 'document',
  'text/plain': 'document',
  'text/csv': 'document',
  'application/msword': 'document',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document': 'document',
};

export interface UploadedFileResult {
  filename: string;
  original_name: string;
  mime_type: string;
  size: number;
  url: string;
  path: string;
}

@Injectable()
export class UploadsService {
  constructor(private readonly config: ConfigService) {}

  async save(file: Express.Multer.File): Promise<UploadedFileResult> {
    if (!file) throw new BadRequestException('No file uploaded');

    const extension = MIME_EXTENSIONS[file.mimetype];
    if (!extension) {
      throw new BadRequestException(
        `Unsupported file type. Allowed: ${Object.keys(MIME_EXTENSIONS).join(', ')}`,
      );
    }

    const maxBytes = Number(this.config.get<number>('maxUploadMb') ?? 5) * 1024 * 1024;
    if (file.size > maxBytes) {
      throw new PayloadTooLargeException(
        `File is too large. Maximum size is ${Math.round(maxBytes / (1024 * 1024))} MB`,
      );
    }

    const kind = MIME_KIND[file.mimetype] ?? 'document';
    const filename = `${randomUUID()}${extension}`;
    const mediaDir = resolve(process.cwd(), 'public', 'media', kind);
    await mkdir(mediaDir, { recursive: true });
    await writeFile(join(mediaDir, filename), file.buffer);

    const publicBaseUrl = (this.config.get<string>('publicBaseUrl') ?? '').replace(/\/$/, '');
    const path = `/public/media/${kind}/${filename}`;

    return {
      filename,
      original_name: file.originalname,
      mime_type: file.mimetype,
      size: file.size,
      url: `${publicBaseUrl}${path}`,
      path,
    };
  }

  async saveMany(files: Express.Multer.File[]): Promise<UploadedFileResult[]> {
    if (!files?.length) throw new BadRequestException('No files uploaded');
    return Promise.all(files.map((file) => this.save(file)));
  }
}
