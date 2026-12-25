import { Injectable } from '@nestjs/common';
import { DeleteObjectCommand, GetObjectCommand, ListObjectsV2Command, PutObjectCommand, S3Client } from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import { createHmac, timingSafeEqual } from 'node:crypto';
import { createReadStream, createWriteStream } from 'node:fs';
import { copyFile, mkdir, readdir, readFile, rm, stat, writeFile } from 'node:fs/promises';
import path from 'node:path';
import type { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { env } from '../config/env';

/**
 * Private file storage for contract pages. S3-compatible in staging and production
 * (Railway storage buckets), a local folder in development. Files are never public:
 * they open through short-lived links.
 */
@Injectable()
export class StorageService {
  private s3: S3Client | null = null;

  private client(): S3Client {
    if (!this.s3) {
      const e = env();
      this.s3 = new S3Client({
        region: e.S3_REGION,
        endpoint: e.S3_ENDPOINT || undefined,
        forcePathStyle: !!e.S3_ENDPOINT,
        credentials: { accessKeyId: e.S3_ACCESS_KEY_ID ?? '', secretAccessKey: e.S3_SECRET_ACCESS_KEY ?? '' },
      });
    }
    return this.s3;
  }

  async put(key: string, body: Buffer, contentType: string) {
    if (env().STORAGE_DRIVER === 's3') {
      await this.client().send(new PutObjectCommand({ Bucket: env().S3_BUCKET, Key: key, Body: body, ContentType: contentType }));
      return;
    }
    const file = this.localPath(key);
    await mkdir(path.dirname(file), { recursive: true });
    await writeFile(file, body);
  }

  /** Uploads a file from disk without holding it in memory. */
  async putFile(key: string, from: string, contentType: string) {
    if (env().STORAGE_DRIVER === 's3') {
      const { size } = await stat(from);
      await this.client().send(
        new PutObjectCommand({ Bucket: env().S3_BUCKET, Key: key, Body: createReadStream(from), ContentLength: size, ContentType: contentType }),
      );
      return;
    }
    const file = this.localPath(key);
    await mkdir(path.dirname(file), { recursive: true });
    await copyFile(from, file);
  }

  /** Downloads a stored file to disk. */
  async getFile(key: string, to: string) {
    if (env().STORAGE_DRIVER === 's3') {
      const res = await this.client().send(new GetObjectCommand({ Bucket: env().S3_BUCKET, Key: key }));
      await pipeline(res.Body as Readable, createWriteStream(to));
      return;
    }
    await copyFile(this.localPath(key), to);
  }

  /** The keys directly under a folder, e.g. "backups", in order. */
  async list(folder: string): Promise<string[]> {
    if (env().STORAGE_DRIVER === 's3') {
      const keys: string[] = [];
      let token: string | undefined;
      do {
        const res = await this.client().send(
          new ListObjectsV2Command({ Bucket: env().S3_BUCKET, Prefix: `${folder}/`, ContinuationToken: token }),
        );
        for (const o of res.Contents ?? []) if (o.Key) keys.push(o.Key);
        token = res.NextContinuationToken;
      } while (token);
      return keys.sort();
    }
    const names = await readdir(this.localPath(folder)).catch((e: NodeJS.ErrnoException) => {
      if (e.code === 'ENOENT') return [];
      throw e;
    });
    return names.map((n) => `${folder}/${n}`).sort();
  }

  async remove(key: string) {
    if (env().STORAGE_DRIVER === 's3') {
      await this.client().send(new DeleteObjectCommand({ Bucket: env().S3_BUCKET, Key: key }));
      return;
    }
    await rm(this.localPath(key), { force: true });
  }

  /** A link that works for 5 minutes. */
  async signedUrl(key: string, fileName: string): Promise<string> {
    if (env().STORAGE_DRIVER === 's3') {
      return getSignedUrl(
        this.client(),
        new GetObjectCommand({
          Bucket: env().S3_BUCKET,
          Key: key,
          ResponseContentDisposition: `inline; filename="${fileName.replace(/"/g, '')}"`,
        }),
        { expiresIn: 300 },
      );
    }
    const exp = Date.now() + 300_000;
    return `/api/attachments/local?key=${encodeURIComponent(key)}&exp=${exp}&sig=${this.sign(key, exp)}`;
  }

  async readLocal(key: string, exp: number, sig: string): Promise<Buffer | null> {
    if (Date.now() > exp) return null;
    const expected = Buffer.from(this.sign(key, exp));
    const given = Buffer.from(sig);
    if (expected.length !== given.length || !timingSafeEqual(expected, given)) return null;
    return readFile(this.localPath(key)).catch(() => null);
  }

  private sign(key: string, exp: number) {
    return createHmac('sha256', env().APP_SECRET).update(`${key}:${exp}`).digest('base64url');
  }

  private localPath(key: string) {
    const root = path.resolve(env().STORAGE_DIR);
    const file = path.resolve(root, key);
    if (!file.startsWith(root + path.sep)) throw new Error('Bad storage key');
    return file;
  }
}
