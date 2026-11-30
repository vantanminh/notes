import { Directory, File, Paths } from 'expo-file-system';
import { ImageManipulator, SaveFormat } from 'expo-image-manipulator';
import * as ImagePicker from 'expo-image-picker';
import { authHeaders, fileUrl } from './api';
import { withoutAppLock } from './appLock';
import { MAX_FILE_BYTES } from './config';
import { open, seal } from './crypto';
import { FileJobs, newId, type FileRef } from './db';
import { getMasterKey } from './keyring';

/** Decrypted attachments live in the app sandbox; R2 only ever sees ciphertext. */
const dir = () => {
  const d = new Directory(Paths.document, 'attachments');
  if (!d.exists) d.create({ intermediates: true });
  return d;
};
const tmpDir = () => {
  const d = new Directory(Paths.cache, 'att-tmp');
  if (!d.exists) d.create({ intermediates: true });
  return d;
};

export const localFile = (id: string) => new File(dir(), id);
const aad = (id: string) => `file:${id}`;

export class FileTooLargeError extends Error {}

async function store(bytes: Uint8Array, meta: Omit<FileRef, 'id' | 'size'>): Promise<FileRef> {
  if (bytes.length > MAX_FILE_BYTES) throw new FileTooLargeError();
  const id = newId();
  await localFile(id).write(bytes);
  FileJobs.add(id, 'upload');
  return { id, size: bytes.length, ...meta };
}

export async function pickImage(fromCamera = false): Promise<FileRef | null> {
  const opts: ImagePicker.ImagePickerOptions = { mediaTypes: ['images'], quality: 1 };
  if (fromCamera && !(await ImagePicker.requestCameraPermissionsAsync()).granted) return null;
  // System pickers can briefly background the app; don't let the app lock cover them.
  const res = await withoutAppLock(() => (fromCamera ? ImagePicker.launchCameraAsync(opts) : ImagePicker.launchImageLibraryAsync(opts)));
  if (res.canceled || !res.assets[0]) return null;
  const asset = res.assets[0];
  const ctx = ImageManipulator.manipulate(asset.uri);
  if (Math.max(asset.width, asset.height) > 2048) ctx.resize(asset.width >= asset.height ? { width: 2048 } : { height: 2048 });
  const out = await (await ctx.renderAsync()).saveAsync({ format: SaveFormat.JPEG, compress: 0.75 });
  const tmp = new File(out.uri);
  const bytes = await tmp.bytes();
  tmp.delete();
  return store(bytes, { name: asset.fileName ?? 'image.jpg', mime: 'image/jpeg', kind: 'image' });
}

export async function pickDocument(): Promise<FileRef | null> {
  const res = await withoutAppLock(() => File.pickFileAsync());
  if (res.canceled) return null;
  const f = res.result;
  if ((f.size ?? 0) > MAX_FILE_BYTES) throw new FileTooLargeError();
  return store(await f.bytes(), { name: f.name, mime: f.type || 'application/octet-stream', kind: 'file' });
}

/** Ensures a decrypted copy exists locally, downloading + decrypting it if needed. */
export async function ensureLocal(id: string): Promise<File> {
  const local = localFile(id);
  if (local.exists) return local;
  const tmp = new File(tmpDir(), `${id}.enc`);
  if (tmp.exists) tmp.delete();
  await File.downloadFileAsync(fileUrl(id), tmp, { headers: authHeaders() });
  try {
    await local.write(open(getMasterKey(), await tmp.bytes(), aad(id)));
  } finally {
    tmp.delete();
  }
  return local;
}

export async function dataUri(ref: Pick<FileRef, 'id' | 'mime'>) {
  return `data:${ref.mime};base64,${await (await ensureLocal(ref.id)).base64()}`;
}

/** Opens an attachment with the system Quick Look preview. */
export async function previewFile(ref: FileRef) {
  const f = await ensureLocal(ref.id);
  const named = new File(tmpDir(), ref.name.replace(/[/\\]/g, '_'));
  if (named.exists) named.delete();
  f.copySync(named);
  await named.preview();
}

/** Runs queued uploads/deletes. Returns false if something must be retried later. */
export async function runFileJobs(): Promise<boolean> {
  let ok = true;
  for (const job of FileJobs.all()) {
    try {
      if (job.op === 'delete') {
        const res = await fetch(fileUrl(job.id), { method: 'DELETE', headers: authHeaders() });
        if (!res.ok) throw new Error(String(res.status));
        const f = localFile(job.id);
        if (f.exists) f.delete();
      } else {
        const src = localFile(job.id);
        if (!src.exists) {
          FileJobs.done(job.id);
          continue;
        }
        const tmp = new File(tmpDir(), `${job.id}.up`);
        try {
          await tmp.write(seal(getMasterKey(), await src.bytes(), aad(job.id)));
          // Expo's iOS background session can trap during app delegate subscriber lookup.
          const res = await tmp.upload(fileUrl(job.id), {
            httpMethod: 'PUT',
            headers: authHeaders(),
            mimeType: 'application/octet-stream',
            sessionType: 'foreground',
          });
          if (res.status === 413) throw new Error('quota');
          if (res.status < 200 || res.status >= 300) throw new Error(String(res.status));
        } finally {
          if (tmp.exists) tmp.delete();
        }
      }
      FileJobs.done(job.id);
    } catch {
      ok = false;
    }
  }
  return ok;
}

export function deleteLocalFiles(ids: string[]) {
  for (const id of ids) {
    const f = localFile(id);
    if (f.exists) f.delete();
  }
}

export function wipeFiles() {
  for (const d of [dir(), tmpDir()]) d.delete();
}
