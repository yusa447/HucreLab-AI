import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PROJECT_ROOT = path.resolve(__dirname, '../..');
const SCRIPT_PATH = path.resolve(__dirname, '../scripts/process-avatar.py');
const SERVICES_CFG_PATH = path.resolve(PROJECT_ROOT, '.local', 'services.config.json');

export const MAX_AVATAR_BYTES = 5 * 1024 * 1024;
const MAX_CONCURRENT_AVATAR_JOBS = 2;
let activeAvatarJobs = 0;

export function hasSupportedImageSignature(buf) {
  if (!Buffer.isBuffer(buf) || buf.length < 12) return false;
  // JPEG: FF D8 FF
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return true;
  // PNG: 89 50 4E 47 0D 0A 1A 0A
  if (
    buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47 &&
    buf[4] === 0x0d && buf[5] === 0x0a && buf[6] === 0x1a && buf[7] === 0x0a
  ) {
    return true;
  }
  // WEBP: RIFF....WEBP
  if (
    buf[0] === 0x52 && buf[1] === 0x49 && buf[2] === 0x46 && buf[3] === 0x46 &&
    buf[8] === 0x57 && buf[9] === 0x45 && buf[10] === 0x42 && buf[11] === 0x50
  ) {
    return true;
  }
  return false;
}

function resolvePythonExe() {
  if (process.env.AVATAR_PYTHON && fs.existsSync(process.env.AVATAR_PYTHON)) {
    return process.env.AVATAR_PYTHON;
  }
  try {
    if (fs.existsSync(SERVICES_CFG_PATH)) {
      const cfg = JSON.parse(fs.readFileSync(SERVICES_CFG_PATH, 'utf8').replace(/^\uFEFF/, ''));
      if (typeof cfg.aiPythonExe === 'string' && cfg.aiPythonExe.trim()) {
        const candidate = path.isAbsolute(cfg.aiPythonExe)
          ? cfg.aiPythonExe
          : path.resolve(PROJECT_ROOT, cfg.aiPythonExe);
        if (fs.existsSync(candidate)) return candidate;
      }
    }
  } catch {
    // Varsayılan adaylara düşülür.
  }
  const candidates = [
    path.resolve(PROJECT_ROOT, 'ai_service', '.venv-cuda', 'Scripts', 'python.exe'),
    path.resolve(PROJECT_ROOT, 'ai_service', '.venv-cpu', 'Scripts', 'python.exe'),
    path.resolve(PROJECT_ROOT, 'ai_service', '.venv', 'Scripts', 'python.exe'),
    path.resolve(PROJECT_ROOT, 'ai_service', '.venv-cuda', 'bin', 'python'),
    path.resolve(PROJECT_ROOT, 'ai_service', '.venv-cpu', 'bin', 'python'),
    path.resolve(PROJECT_ROOT, 'ai_service', '.venv', 'bin', 'python'),
  ];
  for (const c of candidates) {
    if (fs.existsSync(c)) return c;
  }
  return process.platform === 'win32' ? 'python' : 'python3';
}

export function sanitizeAndEncodeAvatar(rawBuffer) {
  return new Promise((resolve, reject) => {
    if (!Buffer.isBuffer(rawBuffer) || rawBuffer.length === 0) {
      return reject(Object.assign(new Error('Profil fotoğrafı dosyası boş.'), { statusCode: 400 }));
    }
    if (rawBuffer.length > MAX_AVATAR_BYTES) {
      return reject(Object.assign(new Error('Profil fotoğrafı en fazla 5 MB olabilir.'), { statusCode: 413 }));
    }
    if (!hasSupportedImageSignature(rawBuffer)) {
      return reject(
        Object.assign(
          new Error('Desteklenmeyen dosya biçimi. Yalnızca gerçek JPG, JPEG, PNG veya WEBP görseller yüklenebilir (SVG desteklenmez).'),
          { statusCode: 400 }
        )
      );
    }

    if (activeAvatarJobs >= MAX_CONCURRENT_AVATAR_JOBS) {
      return reject(Object.assign(new Error('Profil fotoğrafı servisi şu an yoğun. Lütfen birkaç saniye sonra tekrar deneyin.'), { statusCode: 429 }));
    }
    activeAvatarJobs++;
    const releaseJob = () => {
      activeAvatarJobs = Math.max(0, activeAvatarJobs - 1);
    };

    const pyExe = resolvePythonExe();
    const child = spawn(pyExe, [SCRIPT_PATH], {
      shell: false,
      stdio: ['pipe', 'pipe', 'pipe'],
      windowsHide: true,
    });

    const stdoutChunks = [];
    let settled = false;
    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      releaseJob();
      child.kill();
      reject(Object.assign(new Error('Profil fotoğrafı işleme zaman aşımına uğradı.'), { statusCode: 503 }));
    }, 10000);

    child.stdout.on('data', chunk => stdoutChunks.push(chunk));
    child.on('error', () => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      releaseJob();
      reject(Object.assign(new Error('Görsel işleme aracı başlatılamadı.'), { statusCode: 503 }));
    });
    child.on('close', () => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      releaseJob();
      try {
        const parsed = JSON.parse(Buffer.concat(stdoutChunks).toString('utf8'));
        if (!parsed.ok) {
          return reject(Object.assign(new Error(parsed.error || 'Geçersiz görsel dosyası.'), { statusCode: 400 }));
        }
        const buffer = Buffer.from(parsed.b64, 'base64');
        resolve({
          buffer,
          mime: parsed.mime,
          width: parsed.width,
          height: parsed.height,
        });
      } catch {
        reject(Object.assign(new Error('Profil fotoğrafı doğrulanamadı veya işlenemedi.'), { statusCode: 400 }));
      }
    });

    child.stdin.on('error', () => {});
    child.stdin.end(rawBuffer);
  });
}
