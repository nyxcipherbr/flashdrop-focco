#!/usr/bin/env node
/**
 * NyxCipher Technology — Sincronizador de Hot Folder para Nuvem (Render.com)
 *
 * Uso:
 *   node sync-hotfolder.js https://seu-app.onrender.com [caminho-da-pasta]
 *   ou:
 *   SYNC_URL=https://seu-app.onrender.com npm run sync
 */
const fs = require('fs');
const path = require('path');

const remoteArg = process.argv[2] || process.env.SYNC_URL || '';
const remoteBase = remoteArg.trim().replace(/\/+$/, '');
const watchDir = path.resolve(
  process.argv[3] || process.env.HOT_FOLDER || path.join(__dirname, 'hot-folder')
);
const stateFile = path.join(__dirname, 'data', 'sync-state.json');

const IMAGE_EXTENSIONS = new Set(['.jpg', '.jpeg', '.png', '.webp']);
const MIME_BY_EXT = {
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.png': 'image/png',
  '.webp': 'image/webp'
};

if (!remoteBase || !/^https?:\/\//i.test(remoteBase)) {
  console.error('Uso: node sync-hotfolder.js https://seu-site.onrender.com [pasta-opcional]');
  process.exit(1);
}

if (!fs.existsSync(watchDir)) {
  fs.mkdirSync(watchDir, { recursive: true });
}
fs.mkdirSync(path.dirname(stateFile), { recursive: true });

function loadSynced() {
  try {
    if (fs.existsSync(stateFile)) {
      const parsed = JSON.parse(fs.readFileSync(stateFile, 'utf8'));
      if (Array.isArray(parsed)) return new Set(parsed);
    }
  } catch (_) {}
  return new Set();
}

function saveSynced(set) {
  try {
    fs.writeFileSync(stateFile, JSON.stringify(Array.from(set), null, 2), 'utf8');
  } catch (_) {}
}

const synced = loadSynced();
const pending = new Map();
const uploading = new Set();

async function uploadFile(fullPath, filename, ext, sig) {
  uploading.add(sig);
  try {
    const buffer = fs.readFileSync(fullPath);
    const mime = MIME_BY_EXT[ext] || 'image/jpeg';
    const res = await fetch(`${remoteBase}/api/photos`, {
      method: 'POST',
      headers: {
        'Content-Type': mime,
        'x-file-name': filename,
        'x-photo-source': 'hot-folder'
      },
      body: buffer
    });

    if (!res.ok) {
      const errText = await res.text().catch(() => '');
      throw new Error(`HTTP ${res.status} ${errText}`);
    }

    const data = await res.json();
    synced.add(sig);
    saveSynced(synced);
    console.log(`[Sync OK] ${filename} -> ${data.photo ? data.photo.shareUrl : 'enviada'}`);
  } catch (err) {
    console.error(`[Sync Erro] ${filename}: ${err.message} (tentará novamente no próximo ciclo)`);
  } finally {
    uploading.delete(sig);
  }
}

function scan() {
  let files;
  try {
    files = fs.readdirSync(watchDir);
  } catch (err) {
    console.error('[Sync] Erro ao ler pasta:', err.message);
    return;
  }

  for (const filename of files) {
    if (filename.startsWith('.') || filename.endsWith('.tmp') || filename.endsWith('.part')) continue;
    const ext = path.extname(filename).toLowerCase();
    if (!IMAGE_EXTENSIONS.has(ext)) continue;

    const fullPath = path.join(watchDir, filename);
    let stat;
    try {
      stat = fs.statSync(fullPath);
    } catch (_) {
      pending.delete(filename);
      continue;
    }

    if (!stat.isFile() || stat.size < 1024) continue;

    const sig = `${remoteBase}|${filename}:${stat.size}`;
    if (synced.has(sig) || uploading.has(sig)) {
      pending.delete(filename);
      continue;
    }

    const prev = pending.get(filename);
    if (!prev || prev.size !== stat.size) {
      pending.set(filename, { size: stat.size, stable: 1 });
      continue;
    }

    prev.stable += 1;
    if (prev.stable >= 2) {
      pending.delete(filename);
      uploadFile(fullPath, filename, ext, sig);
    }
  }
}

console.log('==============================================================');
console.log('  NYXCIPHER TECHNOLOGY — Sincronizador de Hot Folder (Nuvem)');
console.log('==============================================================');
console.log(`  Pasta monitorada: ${watchDir}`);
console.log(`  Site destino:     ${remoteBase}`);
console.log('  Aguardando novas fotos da câmera profissional...');
console.log('==============================================================');

setInterval(scan, 1200);
scan();
