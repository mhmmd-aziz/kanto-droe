import fs from 'fs';
import path from 'path';
import type { OfficeRuntimeState } from '../shared/types';

export const VIDEOS_DIR = path.resolve(process.cwd(), 'data', 'videos');
const MAX_DEBUG_SCREENSHOTS = 5;
const MAX_FAILED_MP4_KEEP = 2;

export interface VideoPruneResult {
  deletedFiles: string[];
  freedBytes: number;
  keptMp4Files: string[];
  totalRemainingBytes: number;
}

export interface PruneStoredVideosOptions {
  overrideMaxKeep?: number;
  clearScreenshots?: boolean;
}

function getFileSizeSafe(filePath: string): number {
  try {
    return fs.statSync(filePath).size;
  } catch {
    return 0;
  }
}

function extractJobMp4Name(filePath?: string | null, publicUrl?: string | null): string | null {
  if (filePath) {
    const base = path.basename(filePath);
    if (base.endsWith('.mp4')) return base;
  }
  if (publicUrl) {
    const base = path.basename(publicUrl.split('?')[0]);
    if (base.endsWith('.mp4')) return base;
  }
  return null;
}

/**
 * Retain at most `maxKeepUploaded` (default 5) newest completed/uploaded MP4 files on disk
 * and delete older post-upload MP4s, orphan MP4s, and excess debug screenshots to save storage.
 */
export function pruneStoredVideos(
  state: OfficeRuntimeState,
  maxKeepOrOptions?: number | PruneStoredVideosOptions
): VideoPruneResult {
  const overrideMaxKeep =
    typeof maxKeepOrOptions === 'number'
      ? maxKeepOrOptions
      : maxKeepOrOptions?.overrideMaxKeep;
  const clearScreenshots =
    typeof maxKeepOrOptions === 'object' ? Boolean(maxKeepOrOptions?.clearScreenshots) : false;

  const maxKeepUploaded = Math.max(
    0,
    Math.min(50, Math.round(overrideMaxKeep ?? state.config.maxSavedUploadedVideos ?? 5))
  );
  const deletedFiles: string[] = [];
  let freedBytes = 0;

  if (!fs.existsSync(VIDEOS_DIR)) {
    return { deletedFiles, freedBytes, keptMp4Files: [], totalRemainingBytes: 0 };
  }

  const existingFiles = new Set(fs.readdirSync(VIDEOS_DIR));
  const protectedMp4s = new Set<string>();

  const jobsNewestFirst = [...state.jobs].sort((a, b) => {
    const ta = Date.parse(a.completedAt || a.createdAt || '') || 0;
    const tb = Date.parse(b.completedAt || b.createdAt || '') || 0;
    return tb - ta;
  });

  // Pass 1: Protect any active / in-flight job MP4s so generating/uploading is never interrupted
  for (const job of jobsNewestFirst) {
    if (['completed', 'failed'].includes(job.status)) continue;
    const mp4Name = extractJobMp4Name(job.videoFilePath, job.videoUrl);
    if (mp4Name && existingFiles.has(mp4Name)) {
      protectedMp4s.add(mp4Name);
    }
  }

  // Pass 2: Prioritize newest completed/uploaded MP4s up to `maxKeepUploaded`
  let keptCompleted = 0;
  for (const job of jobsNewestFirst) {
    if (job.status !== 'completed') continue;
    const mp4Name = extractJobMp4Name(job.videoFilePath, job.videoUrl);
    const hasFile = Boolean(mp4Name && existingFiles.has(mp4Name));
    if (hasFile && mp4Name && keptCompleted < maxKeepUploaded) {
      protectedMp4s.add(mp4Name);
      keptCompleted += 1;
    } else if (job.videoUrl || job.videoFilePath) {
      job.videoUrl = null;
      job.videoFilePath = null;
    }
  }

  // Pass 3: Always retain up to MAX_FAILED_MP4_KEEP recent failed MP4s for 1-click Telegram resend,
  // unless an explicit manual cleanup requested 0 saved files.
  let keptFailed = 0;
  const maxFailedAllowed =
    overrideMaxKeep === 0 || clearScreenshots ? 0 : MAX_FAILED_MP4_KEEP;
  for (const job of jobsNewestFirst) {
    if (job.status !== 'failed') continue;
    const mp4Name = extractJobMp4Name(job.videoFilePath, job.videoUrl);
    const hasFile = Boolean(mp4Name && existingFiles.has(mp4Name));
    if (hasFile && mp4Name && keptFailed < maxFailedAllowed) {
      protectedMp4s.add(mp4Name);
      keptFailed += 1;
    } else if (job.videoUrl || job.videoFilePath) {
      job.videoUrl = null;
      job.videoFilePath = null;
    }
  }

  // Delete all un-protected MP4 files on disk
  for (const name of existingFiles) {
    if (!name.endsWith('.mp4')) continue;
    if (protectedMp4s.has(name)) continue;
    const fullPath = path.join(VIDEOS_DIR, name);
    const sz = getFileSizeSafe(fullPath);
    try {
      fs.unlinkSync(fullPath);
      deletedFiles.push(name);
      freedBytes += sz;
      existingFiles.delete(name);
    } catch {
      // ignore locked file
    }
  }

  // Trim excess debug PNG screenshots beyond MAX_DEBUG_SCREENSHOTS
  const pngs = Array.from(existingFiles)
    .filter((n) => n.endsWith('.png'))
    .map((n) => {
      const fullPath = path.join(VIDEOS_DIR, n);
      let mtime = 0;
      try {
        mtime = fs.statSync(fullPath).mtimeMs;
      } catch {
        mtime = 0;
      }
      return { name: n, fullPath, mtime };
    })
    .sort((a, b) => b.mtime - a.mtime);

  for (const oldPng of pngs.slice(clearScreenshots ? 0 : MAX_DEBUG_SCREENSHOTS)) {
    const sz = getFileSizeSafe(oldPng.fullPath);
    try {
      fs.unlinkSync(oldPng.fullPath);
      deletedFiles.push(oldPng.name);
      freedBytes += sz;
      existingFiles.delete(oldPng.name);
    } catch {
      // ignore
    }
  }

  let totalRemainingBytes = 0;
  const keptMp4Files: string[] = [];
  for (const name of existingFiles) {
    if (name.endsWith('.mp4')) keptMp4Files.push(name);
    totalRemainingBytes += getFileSizeSafe(path.join(VIDEOS_DIR, name));
  }

  return { deletedFiles, freedBytes, keptMp4Files, totalRemainingBytes };
}

export function getVideoStorageSummary(maxKeep = 5): {
  mp4Count: number;
  pngCount: number;
  totalBytes: number;
  maxSavedUploadedVideos: number;
} {
  if (!fs.existsSync(VIDEOS_DIR)) {
    return { mp4Count: 0, pngCount: 0, totalBytes: 0, maxSavedUploadedVideos: maxKeep };
  }
  let mp4Count = 0;
  let pngCount = 0;
  let totalBytes = 0;
  for (const name of fs.readdirSync(VIDEOS_DIR)) {
    if (name.endsWith('.mp4')) mp4Count += 1;
    else if (name.endsWith('.png')) pngCount += 1;
    totalBytes += getFileSizeSafe(path.join(VIDEOS_DIR, name));
  }
  return { mp4Count, pngCount, totalBytes, maxSavedUploadedVideos: maxKeep };
}
