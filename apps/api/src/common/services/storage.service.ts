import { Injectable } from '@nestjs/common';
import {
  S3Client,
  PutObjectCommand,
  GetObjectCommand,
  DeleteObjectCommand,
  HeadObjectCommand,
  ListObjectsV2Command,
} from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import { Upload } from '@aws-sdk/lib-storage';
import { Readable } from 'node:stream';

const AVATAR_KEY_REGEX = /^avatars\/[a-f0-9-]+\/\d+\.(webp|jpg|png)$/;

@Injectable()
export class StorageService {
  private client: S3Client;
  private bucket: string;
  private publicUrl: string;

  constructor() {
    this.bucket = process.env.STORAGE_BUCKET ?? '';
    this.publicUrl = process.env.STORAGE_PUBLIC_URL ?? '';

    this.client = new S3Client({
      endpoint: process.env.STORAGE_ENDPOINT,
      region: 'auto',
      credentials: {
        accessKeyId: process.env.STORAGE_ACCESS_KEY ?? '',
        secretAccessKey: process.env.STORAGE_SECRET_KEY ?? '',
      },
    });
  }

  isConfigured(): boolean {
    return !!(
      process.env.STORAGE_ENDPOINT &&
      process.env.STORAGE_BUCKET &&
      process.env.STORAGE_ACCESS_KEY &&
      process.env.STORAGE_SECRET_KEY &&
      process.env.STORAGE_PUBLIC_URL
    );
  }

  async generateUploadUrl(key: string, contentType: string): Promise<string> {
    const command = new PutObjectCommand({
      Bucket: this.bucket,
      Key: key,
      ContentType: contentType,
    });
    return getSignedUrl(this.client, command, { expiresIn: 300 });
  }

  async getObjectSize(key: string): Promise<number> {
    const command = new HeadObjectCommand({
      Bucket: this.bucket,
      Key: key,
    });
    const response = await this.client.send(command);
    return response.ContentLength ?? 0;
  }

  async deleteObject(key: string): Promise<void> {
    const command = new DeleteObjectCommand({
      Bucket: this.bucket,
      Key: key,
    });
    await this.client.send(command);
  }

  async listObjects(prefix: string): Promise<string[]> {
    const keys: string[] = [];
    let continuationToken: string | undefined;

    do {
      const command = new ListObjectsV2Command({
        Bucket: this.bucket,
        Prefix: prefix,
        ContinuationToken: continuationToken,
      });
      const response = await this.client.send(command);
      for (const obj of response.Contents ?? []) {
        if (obj.Key) keys.push(obj.Key);
      }
      continuationToken = response.NextContinuationToken;
    } while (continuationToken);

    return keys;
  }

  getPublicUrl(key: string): string {
    return `${this.publicUrl}/${key}`;
  }

  extractKeyFromUrl(publicUrl: string): string | null {
    if (!publicUrl.startsWith(this.publicUrl + '/')) return null;
    return publicUrl.slice(this.publicUrl.length + 1);
  }

  validateAvatarKey(key: string, orgId: string): boolean {
    if (!AVATAR_KEY_REGEX.test(key)) return false;
    return key.startsWith(`avatars/${orgId}/`);
  }

  async generateDownloadUrl(key: string, expiresInSeconds = 3600): Promise<string> {
    const command = new GetObjectCommand({
      Bucket: this.bucket,
      Key: key,
    });
    return getSignedUrl(this.client, command, { expiresIn: expiresInSeconds });
  }

  async uploadBuffer(key: string, buffer: Buffer, contentType: string): Promise<void> {
    const command = new PutObjectCommand({
      Bucket: this.bucket,
      Key: key,
      Body: buffer,
      ContentType: contentType,
    });
    await this.client.send(command);
  }

  async uploadStream(key: string, stream: Readable, contentType: string): Promise<Upload> {
    const upload = new Upload({
      client: this.client,
      params: {
        Bucket: this.bucket,
        Key: key,
        Body: stream,
        ContentType: contentType,
      },
      partSize: 5 * 1024 * 1024,
    });
    await upload.done();
    return upload;
  }

  private static readonly EXPORT_KEY_REGEX = /^exports\/[a-f0-9-]+\/[a-f0-9-]+\.zip$/;

  validateExportKey(key: string, orgId: string): boolean {
    if (!StorageService.EXPORT_KEY_REGEX.test(key)) return false;
    return key.startsWith(`exports/${orgId}/`);
  }
}
