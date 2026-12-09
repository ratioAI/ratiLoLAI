/**
 * The FFmpeg build the recorder downloads on first use; it runs as its own program, never linked into
 * the app. It must be an LGPL build (no x264, x265) of FFmpeg 8.1 or newer for Windows x64 with nvenc,
 * amf and qsv, since 8.1 is the first with gfxcapture (Windows Graphics Capture). New builds are
 * published as a pre-release asset of this repository (.github/workflows/ffmpeg-asset.yml), so the
 * auto updater ignores them, and their URL, size and SHA-256 go here.
 */
export const FFMPEG_BUILD = {
  version: '8.1',
  url: 'https://github.com/ratioAI/ratiLoLAI/releases/download/ffmpeg-8.1-lgpl/ffmpeg-8.1-win64-lgpl.zip',
  /** hex SHA-256 of the zip; empty until the asset is published (the download is refused then) */
  sha256: '7947012ff7ef4fdc8b459186b456716bc2941ac41c8118f128e0a840a97b6646',
  /** size in bytes, for the progress bar when the server sends no length */
  bytes: 167576152,
  license: 'LGPL-2.1-or-later',
  licenseUrl: 'https://www.gnu.org/licenses/old-licenses/lgpl-2.1.html',
  /** where the build and its source come from */
  sourceUrl: 'https://github.com/BtbN/FFmpeg-Builds',
  upstreamUrl: 'https://ffmpeg.org/download.html'
} as const

/** true once a real asset (64 hex digits) is written down above */
export const ffmpegBuildPublished = (build: { sha256: string } = FFMPEG_BUILD): boolean => /^[0-9a-f]{64}$/i.test(build.sha256)
