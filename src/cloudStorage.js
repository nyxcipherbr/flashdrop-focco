/**
 * Persistência permanente na nuvem via Supabase (REST API + Storage nativos, zero pacotes npm).
 * Ativado automaticamente quando SUPABASE_URL e SUPABASE_SERVICE_ROLE_KEY estão definidos.
 * Quando ausentes, o app opera 100% em disco local (modo offline).
 */
class CloudStorage {
  constructor() {
    this.url = (process.env.SUPABASE_URL || '').trim().replace(/\/+$/, '');
    this.key = (process.env.SUPABASE_SERVICE_ROLE_KEY || '').trim();
    this.bucket = (process.env.SUPABASE_BUCKET || 'event-photos').trim();
    this.enabled = Boolean(this.url && this.key);
  }

  headers(extra = {}) {
    const base = { apikey: this.key, ...extra };
    // Chaves legadas JWT (eyJ...) usam Authorization: Bearer; chaves novas sb_secret_ usam apenas apikey
    if (!this.key.startsWith('sb_secret_')) {
      base.Authorization = `Bearer ${this.key}`;
    }
    return base;
  }

  getPublicFileUrl(filename) {
    return `${this.url}/storage/v1/object/public/${this.bucket}/${encodeURIComponent(filename)}`;
  }

  async uploadImage(filename, buffer, mimeType = 'image/jpeg') {
    if (!this.enabled) return null;
    const res = await fetch(
      `${this.url}/storage/v1/object/${this.bucket}/${encodeURIComponent(filename)}`,
      {
        method: 'POST',
        headers: this.headers({
          'Content-Type': mimeType,
          'x-upsert': 'true'
        }),
        body: buffer
      }
    );
    if (!res.ok) {
      const txt = await res.text().catch(() => '');
      throw new Error(`Supabase Storage upload falhou (${res.status}): ${txt}`);
    }
    return this.getPublicFileUrl(filename);
  }

  async deleteImages(filenames) {
    if (!this.enabled || !filenames.length) return;
    const res = await fetch(`${this.url}/storage/v1/object/${this.bucket}`, {
      method: 'DELETE',
      headers: this.headers({ 'Content-Type': 'application/json' }),
      body: JSON.stringify({ prefixes: filenames })
    });
    if (!res.ok) {
      const txt = await res.text().catch(() => '');
      console.error(`[CloudStorage] Aviso ao remover imagens (${res.status}): ${txt}`);
    }
  }

  async loadAll() {
    if (!this.enabled) return null;

    const [settingsRes, photosRes, leadsRes] = await Promise.all([
      fetch(`${this.url}/rest/v1/event_settings?id=eq.default&select=data`, {
        headers: this.headers()
      }),
      fetch(`${this.url}/rest/v1/photos?select=*&order=created_at.desc`, {
        headers: this.headers()
      }),
      fetch(`${this.url}/rest/v1/leads?select=*&order=created_at.desc`, {
        headers: this.headers()
      })
    ]);

    if (!settingsRes.ok || !photosRes.ok || !leadsRes.ok) {
      throw new Error(
        `Falha ao carregar dados do Supabase (settings=${settingsRes.status}, photos=${photosRes.status}, leads=${leadsRes.status})`
      );
    }

    const [settingsRows, photoRows, leadRows] = await Promise.all([
      settingsRes.json(),
      photosRes.json(),
      leadsRes.json()
    ]);

    return {
      settings: settingsRows[0] ? settingsRows[0].data : null,
      photos: photoRows.map((r) => ({
        id: r.id,
        filename: r.filename,
        originalName: r.original_name || r.filename,
        mimeType: r.mime_type || 'image/jpeg',
        size: r.size || 0,
        source: r.source || 'capture',
        hash: r.hash || null,
        remoteUrl: r.remote_url || this.getPublicFileUrl(r.filename),
        downloads: r.downloads || 0,
        createdAt: r.created_at
      })),
      leads: leadRows.map((r) => ({
        id: r.id,
        name: r.name,
        whatsapp: r.whatsapp,
        whatsappDigits: r.whatsapp_digits,
        photoId: r.photo_id || null,
        token: r.token,
        createdAt: r.created_at
      }))
    };
  }

  async saveSettings(settings) {
    if (!this.enabled) return;
    const res = await fetch(`${this.url}/rest/v1/event_settings`, {
      method: 'POST',
      headers: this.headers({
        'Content-Type': 'application/json',
        Prefer: 'resolution=merge-duplicates'
      }),
      body: JSON.stringify({
        id: 'default',
        data: settings,
        updated_at: new Date().toISOString()
      })
    });
    if (!res.ok) {
      console.error('[CloudStorage] Erro ao salvar settings:', res.status, await res.text().catch(() => ''));
    }
  }

  async insertPhoto(photo) {
    if (!this.enabled) return;
    const res = await fetch(`${this.url}/rest/v1/photos`, {
      method: 'POST',
      headers: this.headers({
        'Content-Type': 'application/json',
        Prefer: 'resolution=merge-duplicates'
      }),
      body: JSON.stringify({
        id: photo.id,
        filename: photo.filename,
        original_name: photo.originalName,
        mime_type: photo.mimeType,
        size: photo.size,
        source: photo.source,
        hash: photo.hash,
        remote_url: photo.remoteUrl || null,
        downloads: photo.downloads || 0,
        created_at: photo.createdAt
      })
    });
    if (!res.ok) {
      console.error('[CloudStorage] Erro ao salvar foto no banco:', res.status, await res.text().catch(() => ''));
    }
  }

  async updatePhotoDownloads(photoId, downloads) {
    if (!this.enabled) return;
    const res = await fetch(`${this.url}/rest/v1/photos?id=eq.${encodeURIComponent(photoId)}`, {
      method: 'PATCH',
      headers: this.headers({ 'Content-Type': 'application/json' }),
      body: JSON.stringify({ downloads })
    });
    if (!res.ok) {
      console.error('[CloudStorage] Erro ao atualizar downloads:', res.status);
    }
  }

  async deletePhotoRow(photoId) {
    if (!this.enabled) return;
    await fetch(`${this.url}/rest/v1/photos?id=eq.${encodeURIComponent(photoId)}`, {
      method: 'DELETE',
      headers: this.headers()
    });
  }

  async clearAllPhotoRows() {
    if (!this.enabled) return;
    await fetch(`${this.url}/rest/v1/photos?id=not.is.null`, {
      method: 'DELETE',
      headers: this.headers()
    });
  }

  async insertLead(lead) {
    if (!this.enabled) return;
    const res = await fetch(`${this.url}/rest/v1/leads`, {
      method: 'POST',
      headers: this.headers({ 'Content-Type': 'application/json' }),
      body: JSON.stringify({
        id: lead.id,
        name: lead.name,
        whatsapp: lead.whatsapp,
        whatsapp_digits: lead.whatsappDigits,
        photo_id: lead.photoId || null,
        token: lead.token,
        created_at: lead.createdAt
      })
    });
    if (!res.ok) {
      console.error('[CloudStorage] Erro ao salvar lead no banco:', res.status, await res.text().catch(() => ''));
    }
  }
}

module.exports = { CloudStorage };
