const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { UPLOADS_DIR } = require('./store');
const { detectImageType, sanitizeFilename } = require('./security');

const IMAGE_EXTENSIONS = new Set(['.jpg', '.jpeg', '.png', '.webp']);

const MIME_BY_EXT = {
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.png': 'image/png',
  '.webp': 'image/webp'
};

/**
 * Monitora uma pasta (Hot Folder) para câmeras profissionais via tethering / Wi-Fi / cartão SD.
 * Combina fs.watch + polling de estabilidade de tamanho para evitar ler arquivos incompletos.
 */
class HotFolderWatcher {
  constructor(store, onNewPhoto) {
    this.store = store;
    this.onNewPhoto = onNewPhoto;
    this.watcher = null;
    this.pollTimer = null;
    this.folderPath = null;
    this.pendingFiles = new Map(); // filename -> { size, stableCount }
    this.processedSignatures = new Set();
    this.status = {
      active: false,
      folderPath: '',
      lastScanAt: null,
      lastError: null,
      ingestedCount: 0
    };
  }

  start(folderPath) {
    this.stop();
    const resolved = path.resolve(folderPath);
    this.folderPath = resolved;
    this.status.folderPath = resolved;
    this.status.lastError = null;

    try {
      if (!fs.existsSync(resolved)) {
        fs.mkdirSync(resolved, { recursive: true });
      }

      // Carrega assinaturas já importadas
      for (const p of this.store.getPhotos()) {
        if (p.source === 'hot-folder') {
          this.processedSignatures.add(`${p.originalName}:${p.size}`);
        }
      }

      this.watcher = fs.watch(resolved, { persistent: false }, (eventType, filename) => {
        if (!filename) return;
        this.checkCandidate(filename);
      });

      this.watcher.on('error', (err) => {
        this.status.lastError = err.message;
      });

      // Polling a cada 1.2s garante detecção confiável e estabilidade de arquivos grandes de DSLR
      this.pollTimer = setInterval(() => this.scanFolder(), 1200);
      this.status.active = true;
      this.scanFolder();
      console.log(`[HotFolder] Monitorando: ${resolved}`);
    } catch (err) {
      this.status.active = false;
      this.status.lastError = err.message;
      console.error('[HotFolder] Erro ao iniciar monitoramento:', err.message);
    }
  }

  stop() {
    if (this.watcher) {
      try {
        this.watcher.close();
      } catch (_) {}
      this.watcher = null;
    }
    if (this.pollTimer) {
      clearInterval(this.pollTimer);
      this.pollTimer = null;
    }
    this.pendingFiles.clear();
    this.status.active = false;
  }

  getStatus() {
    return { ...this.status };
  }

  scanFolder() {
    if (!this.folderPath || !fs.existsSync(this.folderPath)) return;
    this.status.lastScanAt = new Date().toISOString();
    let entries;
    try {
      entries = fs.readdirSync(this.folderPath);
    } catch (err) {
      this.status.lastError = err.message;
      return;
    }

    for (const filename of entries) {
      this.checkCandidate(filename);
    }
  }

  checkCandidate(filename) {
    if (filename.startsWith('.') || filename.endsWith('.tmp') || filename.endsWith('.part')) {
      return;
    }
    const ext = path.extname(filename).toLowerCase();
    if (!IMAGE_EXTENSIONS.has(ext)) return;

    const fullPath = path.join(this.folderPath, filename);
    let stat;
    try {
      stat = fs.statSync(fullPath);
    } catch (_) {
      this.pendingFiles.delete(filename);
      return;
    }

    if (!stat.isFile() || stat.size < 1024) return;

    const sig = `${filename}:${stat.size}`;
    if (this.processedSignatures.has(sig) || this.store.hasPhotoBySourceSignature(filename, stat.size)) {
      this.processedSignatures.add(sig);
      this.pendingFiles.delete(filename);
      return;
    }

    const prev = this.pendingFiles.get(filename);
    if (!prev || prev.size !== stat.size) {
      this.pendingFiles.set(filename, { size: stat.size, stableCount: 1 });
      return;
    }

    prev.stableCount += 1;
    // Aguarda 1 ciclo consecutivo com tamanho estável (~1.2s) para garantir escrita finalizada
    if (prev.stableCount >= 2) {
      this.pendingFiles.delete(filename);
      this.ingestFile(fullPath, filename, ext, stat.size);
    }
  }

  async ingestFile(fullPath, originalName, ext, size) {
    try {
      const buffer = fs.readFileSync(fullPath);
      const detected = detectImageType(buffer);
      if (!detected) {
        this.status.lastError = `Arquivo ignorado (não é imagem válida): ${originalName}`;
        return;
      }

      const hash = crypto.createHash('sha1').update(buffer).digest('hex').slice(0, 12);
      const storedFilename = `hf_${Date.now()}_${hash}${detected.ext}`;
      const destPath = path.join(UPLOADS_DIR, storedFilename);
      fs.writeFileSync(destPath, buffer);

      const mimeType = detected.mimeType;
      let remoteUrl = null;
      if (this.store.cloud && this.store.cloud.enabled) {
        remoteUrl = await this.store.cloud.uploadImage(storedFilename, buffer, mimeType);
      }

      const sig = `${originalName}:${size}`;
      this.processedSignatures.add(sig);

      const photo = this.store.addPhoto({
        filename: storedFilename,
        originalName: sanitizeFilename(originalName, storedFilename),
        mimeType,
        size: buffer.length,
        source: 'hot-folder',
        hash,
        remoteUrl
      });

      this.status.ingestedCount += 1;
      console.log(`[HotFolder] Nova foto importada: ${originalName} -> ID ${photo.id}`);
      if (typeof this.onNewPhoto === 'function') {
        this.onNewPhoto(photo);
      }
    } catch (err) {
      this.status.lastError = `Falha ao importar ${originalName}: ${err.message}`;
      console.error('[HotFolder] Erro ao importar arquivo:', err.message);
    }
  }
}

module.exports = { HotFolderWatcher };
