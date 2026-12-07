const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { CloudStorage } = require('./cloudStorage');
const { hashPin, verifyPin, safeEqual, sanitizePublicUrl } = require('./security');

const DATA_DIR = process.env.DATA_DIR
  ? path.resolve(process.env.DATA_DIR)
  : path.join(__dirname, '..', 'data');
const UPLOADS_DIR = path.join(DATA_DIR, 'uploads');
const DB_PATH = path.join(DATA_DIR, 'db.json');
const DEFAULT_HOT_FOLDER = path.join(__dirname, '..', 'hot-folder');

function getEnvPublicUrl() {
  const raw = process.env.PUBLIC_URL || process.env.RENDER_EXTERNAL_URL || '';
  return raw.trim().replace(/\/+$/, '');
}

function ensureDirectories(hotFolderPath) {
  for (const dir of [DATA_DIR, UPLOADS_DIR, hotFolderPath || DEFAULT_HOT_FOLDER]) {
    if (!fs.existsSync(dir)) {
      fs.mkdirSync(dir, { recursive: true });
    }
  }
}

function generateInitialPin() {
  if (process.env.ADMIN_PIN && process.env.ADMIN_PIN.trim().length >= 6) {
    return { pin: process.env.ADMIN_PIN.trim(), generated: false };
  }
  const generatedPin = crypto.randomBytes(9).toString('base64url');
  return { pin: generatedPin, generated: true };
}

function defaultState() {
  const envPublicUrl = getEnvPublicUrl();
  const { pin, generated } = generateInitialPin();
  const { hash, salt } = hashPin(pin);
  if (generated) {
    console.log('==============================================================');
    console.log('  [SEGURANÇA] Primeiro acesso detectado — PIN Admin gerado:');
    console.log(`  PIN TEMPORÁRIO: ${pin}`);
    console.log('  Salve este PIN ou defina a variável de ambiente ADMIN_PIN.');
    console.log('==============================================================');
  }
  return {
    settings: {
      eventName: 'Natal dos Sonhos 2026 - UNEMAT ODS COMUNIDADE',
      eventSubtitle: 'Cobertura Fotográfica em Tempo Real',
      eventDate: '2026-12-12',
      mode: envPublicUrl ? 'online' : 'offline', // 'offline' | 'online'
      publicUrl: envPublicUrl,
      selectedLocalIp: '',
      hotFolderPath: DEFAULT_HOT_FOLDER,
      requireLead: true,
      autoAdvanceSeconds: 12,
      adminPinHash: hash,
      adminPinSalt: salt,
      brandName: 'NyxCipher Technology'
    },
    photos: [],
    leads: []
  };
}

function migratePinToHash(settings) {
  let changed = false;
  if (settings.adminPin) {
    const { hash, salt } = hashPin(settings.adminPin);
    settings.adminPinHash = hash;
    settings.adminPinSalt = salt;
    delete settings.adminPin;
    changed = true;
  }
  if (!settings.adminPinHash || !settings.adminPinSalt) {
    const { pin, generated } = generateInitialPin();
    const { hash, salt } = hashPin(pin);
    settings.adminPinHash = hash;
    settings.adminPinSalt = salt;
    changed = true;
    if (generated) {
      console.log(`[SEGURANÇA] PIN Admin gerado automaticamente: ${pin}`);
    }
  }
  return changed;
}

class Store {
  constructor() {
    ensureDirectories(DEFAULT_HOT_FOLDER);
    this.cloud = new CloudStorage();
    this.state = this.load();
    ensureDirectories(this.state.settings.hotFolderPath);
  }

  async initCloud() {
    if (!this.cloud.enabled) return;
    try {
      const remote = await this.cloud.loadAll();
      if (!remote) return;
      const defaults = defaultState();
      if (remote.settings) {
        this.state.settings = { ...defaults.settings, ...remote.settings };
      } else {
        await this.cloud.saveSettings(this.state.settings);
      }
      this.state.photos = remote.photos;
      this.state.leads = remote.leads;
      this.save();
      console.log(
        `[CloudStorage] Conectado ao Supabase: ${this.state.photos.length} foto(s) e ${this.state.leads.length} lead(s) restaurados.`
      );
    } catch (err) {
      console.error('[CloudStorage] Aviso ao sincronizar na inicialização:', err.message);
    }
  }

  load() {
    if (!fs.existsSync(DB_PATH)) {
      const initial = defaultState();
      this.writeAtomic(initial);
      return initial;
    }
    try {
      const raw = fs.readFileSync(DB_PATH, 'utf8');
      const parsed = JSON.parse(raw);
      const defaults = defaultState();
      const merged = {
        settings: { ...defaults.settings, ...(parsed.settings || {}) },
        photos: Array.isArray(parsed.photos) ? parsed.photos : [],
        leads: Array.isArray(parsed.leads) ? parsed.leads : []
      };
      if (migratePinToHash(merged.settings)) {
        this.writeAtomic(merged);
      }
      return merged;
    } catch (err) {
      console.error('[Store] Falha ao ler db.json, restaurando padrão:', err.message);
      const fallback = defaultState();
      this.writeAtomic(fallback);
      return fallback;
    }
  }

  writeAtomic(data) {
    const tmp = `${DB_PATH}.${process.pid}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(data, null, 2), { encoding: 'utf8', mode: 0o600 });
    fs.renameSync(tmp, DB_PATH);
  }

  save() {
    this.writeAtomic(this.state);
  }

  verifyAdminPin(pin) {
    if (process.env.ADMIN_PIN && safeEqual(pin, process.env.ADMIN_PIN)) {
      return true;
    }
    return verifyPin(pin, this.state.settings.adminPinHash, this.state.settings.adminPinSalt);
  }

  getSettings() {
    const { adminPin, adminPinHash, adminPinSalt, ...safe } = this.state.settings;
    return safe;
  }

  getPublicSettings() {
    const { adminPin, adminPinHash, adminPinSalt, hotFolderPath, ...safe } = this.state.settings;
    return safe;
  }

  updateSettings(patch) {
    const allowed = [
      'eventName',
      'eventSubtitle',
      'eventDate',
      'mode',
      'publicUrl',
      'selectedLocalIp',
      'hotFolderPath',
      'requireLead',
      'autoAdvanceSeconds'
    ];
    for (const key of allowed) {
      if (patch[key] !== undefined) {
        if (key === 'mode') {
          this.state.settings.mode = patch[key] === 'online' ? 'online' : 'offline';
        } else if (key === 'requireLead') {
          this.state.settings.requireLead = Boolean(patch[key]);
        } else if (key === 'autoAdvanceSeconds') {
          const n = Number(patch[key]);
          if (Number.isFinite(n) && n >= 0 && n <= 300) {
            this.state.settings.autoAdvanceSeconds = Math.round(n);
          }
        } else if (key === 'publicUrl') {
          const cleanUrl = sanitizePublicUrl(patch[key]);
          if (cleanUrl === null) {
            throw new Error('URL pública inválida. Use http:// ou https://');
          }
          this.state.settings.publicUrl = cleanUrl;
        } else if (typeof patch[key] === 'string') {
          const maxLen = key === 'eventSubtitle' ? 180 : 120;
          this.state.settings[key] = patch[key].trim().slice(0, maxLen);
        }
      }
    }

    const newPin = patch.newAdminPin || patch.adminPin;
    if (typeof newPin === 'string' && newPin.trim().length > 0) {
      const trimmed = newPin.trim();
      if (trimmed.length < 6) {
        throw new Error('O novo PIN deve ter pelo menos 6 caracteres.');
      }
      const { hash, salt } = hashPin(trimmed);
      this.state.settings.adminPinHash = hash;
      this.state.settings.adminPinSalt = salt;
      delete this.state.settings.adminPin;
    }

    if (!this.state.settings.hotFolderPath) {
      this.state.settings.hotFolderPath = DEFAULT_HOT_FOLDER;
    }
    ensureDirectories(this.state.settings.hotFolderPath);
    this.save();
    this.cloud.saveSettings(this.state.settings).catch(() => {});
    return this.getSettings();
  }

  addPhoto({ filename, originalName, mimeType, size, source, hash, remoteUrl }) {
    const id = crypto.randomBytes(4).toString('hex');
    const photo = {
      id,
      filename,
      originalName: originalName || filename,
      mimeType: mimeType || 'image/jpeg',
      size: size || 0,
      source: source || 'capture', // 'hot-folder' | 'capture' | 'admin'
      hash: hash || null,
      remoteUrl: remoteUrl || null,
      downloads: 0,
      createdAt: new Date().toISOString()
    };
    this.state.photos.unshift(photo);
    this.save();
    this.cloud.insertPhoto(photo).catch(() => {});
    return photo;
  }

  getPhotos() {
    return this.state.photos;
  }

  getPhotoById(id) {
    return this.state.photos.find((p) => p.id === id) || null;
  }

  hasPhotoBySourceSignature(originalName, size) {
    return this.state.photos.some(
      (p) => p.source === 'hot-folder' && p.originalName === originalName && p.size === size
    );
  }

  incrementDownload(photoId) {
    const photo = this.getPhotoById(photoId);
    if (photo) {
      photo.downloads = (photo.downloads || 0) + 1;
      this.save();
      this.cloud.updatePhotoDownloads(photoId, photo.downloads).catch(() => {});
    }
    return photo;
  }

  deletePhoto(id) {
    const idx = this.state.photos.findIndex((p) => p.id === id);
    if (idx === -1) return null;
    const [removed] = this.state.photos.splice(idx, 1);
    const filePath = path.join(UPLOADS_DIR, removed.filename);
    if (fs.existsSync(filePath)) {
      try {
        fs.unlinkSync(filePath);
      } catch (_) {
        // ignora erro de remoção
      }
    }
    this.save();
    this.cloud.deletePhotoRow(removed.id).catch(() => {});
    this.cloud.deleteImages([removed.filename]).catch(() => {});
    return removed;
  }

  clearAllPhotos() {
    const filenames = this.state.photos.map((p) => p.filename);
    for (const p of this.state.photos) {
      const filePath = path.join(UPLOADS_DIR, p.filename);
      if (fs.existsSync(filePath)) {
        try {
          fs.unlinkSync(filePath);
        } catch (_) {}
      }
    }
    this.state.photos = [];
    this.save();
    this.cloud.clearAllPhotoRows().catch(() => {});
    this.cloud.deleteImages(filenames).catch(() => {});
  }

  addLead({ name, whatsapp, photoId }) {
    const cleanPhone = String(whatsapp || '').replace(/\D/g, '');
    const token = crypto.randomBytes(12).toString('hex');
    const lead = {
      id: crypto.randomBytes(5).toString('hex'),
      name: String(name || '').trim(),
      whatsapp: String(whatsapp || '').trim(),
      whatsappDigits: cleanPhone,
      photoId: photoId || null,
      token,
      createdAt: new Date().toISOString()
    };
    this.state.leads.unshift(lead);
    this.save();
    this.cloud.insertLead(lead).catch(() => {});
    return lead;
  }

  getLeads() {
    return this.state.leads;
  }

  validateDownloadToken(photoId, token) {
    if (!this.state.settings.requireLead) return true;
    if (!token || typeof token !== 'string') return false;
    return this.state.leads.some(
      (l) => safeEqual(l.token, token) && (!l.photoId || l.photoId === photoId)
    );
  }

  getStats() {
    const uniqueWhatsapps = new Set(
      this.state.leads.map((l) => l.whatsappDigits).filter(Boolean)
    );
    const totalDownloads = this.state.photos.reduce((acc, p) => acc + (p.downloads || 0), 0);
    return {
      totalPhotos: this.state.photos.length,
      hotFolderPhotos: this.state.photos.filter((p) => p.source === 'hot-folder').length,
      capturePhotos: this.state.photos.filter((p) => p.source === 'capture').length,
      totalLeads: this.state.leads.length,
      uniqueWhatsapps: uniqueWhatsapps.size,
      totalDownloads
    };
  }
}

module.exports = {
  Store,
  DATA_DIR,
  UPLOADS_DIR,
  DEFAULT_HOT_FOLDER
};
