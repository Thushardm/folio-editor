import { StorageProvider } from './StorageProvider.js';

/**
 * Phase 2 Cloud Storage Stub (AWS S3 / Cloudflare R2 / MinIO).
 * Drop in @aws-sdk/client-s3 when ready to offer optional cloud sync.
 */
export class S3Provider extends StorageProvider {
  constructor({ bucket, region, prefix = '', credentials }) {
    super();
    this.bucket = bucket;
    this.region = region;
    this.prefix = prefix;
    this.credentials = credentials;
  }

  get id() { return 'aws-s3'; }
  get label() { return `S3: ${this.bucket}`; }
  get rootName() { return this.bucket; }

  async listTree() {
    // TODO: Use ListObjectsV2Command with Delimiter: '/'
    throw new Error('S3Provider not yet configured. Connect a Local Folder in Phase 1.');
  }
}