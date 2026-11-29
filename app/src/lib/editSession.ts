import { Api } from './api';
import { newId } from './db';

export const RENEW_EDIT_MS = 10_000;

const holders = new Map<string, string>();
export const editHolder = (id: string) => holders.get(id);
export const newEditHolder = newId;

export function registerEdit(id: string, holder: string) {
  holders.set(id, holder);
}

export async function releaseEdit(id: string, holder: string) {
  if (holders.get(id) === holder) holders.delete(id);
  await Api.releaseEdit(id, holder);
}
