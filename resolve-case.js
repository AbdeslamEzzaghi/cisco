import fs from 'fs';
import path from 'path';

export function resolveCaseInsensitive(filePath) {
  if (fs.existsSync(filePath)) return filePath;

  const parts = filePath.split(path.sep);
  if (parts.length === 0) return filePath;

  let currentPath = parts[0] === '' ? '/' : parts[0];
  if (currentPath === '') currentPath = '.'; // For relative paths

  for (let i = parts[0] === '' ? 1 : 0; i < parts.length; i++) {
    const part = parts[i];
    if (part === '') continue;

    const currentPathExists = fs.existsSync(currentPath);
    if (!currentPathExists) return null; // Parent directory doesn't exist

    const files = fs.readdirSync(currentPath);
    const match = files.find(f => f.toLowerCase() === part.toLowerCase());

    if (match) {
      currentPath = path.join(currentPath, match);
    } else {
      return null; // Not found at all
    }
  }

  return currentPath;
}
