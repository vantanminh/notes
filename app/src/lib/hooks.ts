import { useEffect, useState } from 'react';
import { Notes, type Note } from './db';
import { notesChanged, syncStatusChanged } from './events';
import { getSyncState } from './sync';

export function useNotes(): Note[] {
  const [notes, setNotes] = useState(Notes.list);
  useEffect(() => notesChanged.on(() => setNotes(Notes.list())), []);
  return notes;
}

export function useSyncState() {
  const [s, setS] = useState(getSyncState);
  useEffect(() => syncStatusChanged.on(() => setS(getSyncState())), []);
  return s;
}
