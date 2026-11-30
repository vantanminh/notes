import { ActionSheetIOS, Alert } from 'react-native';
import { Api, ApiError } from './api';
import { openJSON, sealJSON } from './crypto';
import { FolderJobs, Meta } from './db';
import { errorMessage } from './errors';
import { createFolderStore, FolderError, noteFolder, sortedFolders, UNFILED, type Folder } from './folderStore';
import { getMasterKey } from './keyring';
import { promptText } from './prompt';

const CACHE = 'encrypted_folders_v1';

export const folders = createFolderStore({
  masterKey: getMasterKey,
  pull: Api.pullFolders,
  push: Api.pushFolders,
  open: (data, aad) => openJSON(getMasterKey(), data, aad),
  seal: (index, aad) => sealJSON(getMasterKey(), index, aad),
  isConflict: (error) => error instanceof ApiError && error.code === 'folder_conflict',
  cache: {
    get: () => JSON.parse(Meta.get(CACHE) ?? 'null'),
    set: (snapshot) => Meta.set(CACHE, JSON.stringify(snapshot)),
  },
});

export async function requestFolderUnlock(folder: Folder) {
  const password = await promptText('Mở khoá thư mục', folder.name);
  if (!password) return;
  try {
    await folders.unlock(folder, password);
  } catch (error) {
    Alert.alert(errorMessage(error));
  }
}

export async function syncFolders() {
  await folders.refresh();
  for (const { note_id, folder_id } of FolderJobs.ready()) {
    try {
      await folders.move(note_id, folder_id, true);
    } catch (error) {
      if (error instanceof FolderError && error.code === 'folder_locked') continue;
      if (!(error instanceof FolderError && error.code === 'folder_missing')) throw error;
    }
    FolderJobs.done(note_id, folder_id);
  }
}

export function chooseNoteFolder(noteId: string) {
  void (async () => {
    await folders.refresh();
    const index = folders.snapshot();
    const current = noteFolder(index, noteId);
    if (folders.lockedFolderFor(noteId)) throw new FolderError('folder_locked');
    const destinations = [{ id: UNFILED, name: 'Chưa phân loại' }, ...sortedFolders(index)]
      .filter((f) => f.id !== current && !folders.isLocked(f));
    if (!destinations.length) {
      Alert.alert('Không có thư mục để chuyển đến', 'Mở khóa thư mục đích hoặc tạo một thư mục mới.');
      return;
    }
    ActionSheetIOS.showActionSheetWithOptions(
      { title: 'Chuyển đến thư mục', options: [...destinations.map((f) => f.name), 'Hủy'], cancelButtonIndex: destinations.length },
      (i) => {
        const destination = destinations[i];
        if (destination) void folders.move(noteId, destination.id).catch((error) => Alert.alert(errorMessage(error)));
      },
    );
  })().catch((error) => Alert.alert(errorMessage(error)));
}
