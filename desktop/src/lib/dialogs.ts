import { open, save } from '@tauri-apps/plugin-dialog';
import { isTauriRuntime } from './ipc';

export async function pickArchiveFolder(title: string): Promise<string | null> {
  if (!isTauriRuntime()) {
    return 'D:\\Archive-it-Archive';
  }
  const result = await open({
    directory: true,
    multiple: false,
    title,
  });
  return typeof result === 'string' ? result : null;
}

export async function pickDocumentFiles(
  title: string,
  extensions: string[],
  multiple = false
): Promise<string[]> {
  if (!isTauriRuntime()) {
    return multiple ? ['C:\\Sample\\page-extra.jpg'] : ['C:\\Sample\\relinked.pdf'];
  }
  const result = await open({
    directory: false,
    multiple,
    title,
    filters: [{ name: 'Documents', extensions }],
  });
  if (!result) return [];
  return Array.isArray(result) ? result : [result];
}

export async function pickCsvSavePath(title: string, defaultName: string): Promise<string | null> {
  if (!isTauriRuntime()) {
    return `D:\\Archive-it-Archive\\${defaultName}`;
  }
  const result = await save({
    title,
    defaultPath: defaultName,
    filters: [{ name: 'CSV (Excel UTF-8)', extensions: ['csv'] }],
  });
  return result ?? null;
}
