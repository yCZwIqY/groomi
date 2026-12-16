import fs from 'node:fs/promises';
import path from 'node:path';

export async function ensureDirectory(dirPath: string) {
  await fs.mkdir(dirPath, {
    recursive: true,
  });
}

export async function pathExists(targetPath: string) {
  try {
    await fs.access(targetPath);
    return true;
  } catch {
    return false;
  }
}

export async function readTextFile(filePath: string) {
  return fs.readFile(filePath, 'utf8');
}

export async function deleteFile(targetPath: string) {
  await fs.rm(targetPath, { recursive: true });
}
