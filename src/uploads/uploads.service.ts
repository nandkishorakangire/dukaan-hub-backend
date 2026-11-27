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
  'application/pdf': '.pdf',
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

    const filename = `${randomUUID()}${extension}`;
    const uploadDir = resolve(
      process.cwd(),
      this.config.get<string>('uploadDir') ?? 'uploads',
    );
    await mkdir(uploadDir, { recursive: true });
    await writeFile(join(uploadDir, filename), file.buffer);

    const publicBaseUrl = (this.config.get<string>('publicBaseUrl') ?? '').replace(/\/$/, '');
    const path = `/uploads/${filename}`;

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
