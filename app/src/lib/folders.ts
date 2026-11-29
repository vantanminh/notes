import { ActionSheetIOS, Alert } from 'react-native';
import { Api, ApiError } from './api';
import { openJSON, sealJSON } from './crypto';
import { FolderJobs, Meta } from './db';
import { errorMessage } from './errors';
import { createFolderStore, FolderError, noteFolder, sortedFolders, UNFILED } from './folderStore';
import { getMasterKey } from './keyring';

const CACHE = 'encrypted_folders_v1';

export const folders = createFolderStore({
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

export async function syncFolders() {
  await folders.refresh();
  for (const { note_id, folder_id } of FolderJobs.ready()) {
    try {
      await folders.move(note_id, folder_id, true);
    } catch (error) {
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
    const destinations = [{ id: UNFILED, name: 'Chưa phân loại' }, ...sortedFolders(index)].filter((f) => f.id !== current);
    if (!destinations.length) {
      Alert.alert('Chưa có thư mục', 'Tạo thư mục từ danh sách ghi chú trước.');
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
