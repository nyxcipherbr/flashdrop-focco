const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { Store, UPLOADS_DIR } = require('./src/store');
const { HotFolderWatcher } = require('./src/hotfolder');
const { getLocalIPv4Addresses, getPrimaryLocalIP, getActiveBaseUrl } = require('./src/network');
const {
  SESSION_COOKIE_NAME,
  SessionManager,
  parseCookies,
  buildSessionCookie,
  getClientIp,
  RateLimiter,
  detectImageType,
  sanitizeFilename,
  csvSafeCell,
  getSecurityHeaders
} = require('./src/security');

const PORT = Number(process.env.PORT) || 3000;
const HOST = process.env.HOST || '0.0.0.0';
const PUBLIC_DIR = path.join(__dirname, 'public');
const MAX_UPLOAD_BYTES = 25 * 1024 * 1024; // 25MB

const store = new Store();
const sessions = new SessionManager();
const limiter = new RateLimiter();
const sseClients = new Set();

function broadcastEvent(event, payload) {
  const data = `event: ${event}\ndata: ${JSON.stringify(payload)}\n\n`;
  for (const res of sseClients) {
    try {
      res.write(data);
    } catch (_) {
      sseClients.delete(res);
    }
  }
}

function serializePhoto(photo) {
  const baseUrl = getActiveBaseUrl(store.getSettings(), PORT);
  return {
    ...photo,
    imageUrl: photo.remoteUrl || `/uploads/${encodeURIComponent(photo.filename)}`,
    pagePath: `/p/${photo.id}`,
    shareUrl: `${baseUrl}/p/${photo.id}`
  };
}

const hotFolder = new HotFolderWatcher(store, (photo) => {
  broadcastEvent('photo:new', serializePhoto(photo));
});

hotFolder.start(store.getSettings().hotFolderPath);

const STATIC_MIME = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon'
};

function sendJson(req, res, status, data, extraHeaders = {}) {
  const body = JSON.stringify(data);
  res.writeHead(status, {
    ...getSecurityHeaders(req),
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    ...extraHeaders
  });
  res.end(body);
}

function sendFile(req, res, filePath, contentType, extraHeaders = {}, isUploadAsset = false) {
  if (!fs.existsSync(filePath)) {
    res.writeHead(404, { ...getSecurityHeaders(req), 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('Arquivo não encontrado');
    return;
  }
  const stat = fs.statSync(filePath);
  res.writeHead(200, {
    ...getSecurityHeaders(req, isUploadAsset),
    'Content-Type': contentType || 'application/octet-stream',
    'Content-Length': stat.size,
    ...extraHeaders
  });
  fs.createReadStream(filePath).pipe(res);
}

function readBody(req, maxBytes = 2 * 1024 * 1024) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let total = 0;
    req.on('data', (chunk) => {
      total += chunk.length;
      if (total > maxBytes) {
        reject(new Error('PAYLOAD_TOO_LARGE'));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => resolve(Buffer.concat(chunks)));
    req.on('error', reject);
  });
}

async function readJsonBody(req, maxBytes = 2 * 1024 * 1024) {
  const buf = await readBody(req, maxBytes);
  if (!buf.length) return {};
  return JSON.parse(buf.toString('utf8'));
}

function getAdminToken(req) {
  const cookies = parseCookies(req);
  if (cookies[SESSION_COOKIE_NAME]) return cookies[SESSION_COOKIE_NAME];
  const auth = String(req.headers.authorization || '');
  if (auth.startsWith('Bearer ')) return auth.slice(7).trim();
  return null;
}

function isAdminAuthorized(req) {
  const token = getAdminToken(req);
  if (token && sessions.verify(token)) return true;
  return false;
}

function getNetworkInfo() {
  const settings = store.getSettings();
  const interfaces = getLocalIPv4Addresses();
  const primaryIp = getPrimaryLocalIP(settings.selectedLocalIp);
  const localBaseUrl = `http://${primaryIp}:${PORT}`;
  const activeBaseUrl = getActiveBaseUrl(settings, PORT);
  return {
    port: PORT,
    interfaces,
    primaryIp,
    localBaseUrl,
    activeBaseUrl,
    mode: settings.mode,
    publicUrl: settings.publicUrl || ''
  };
}

const server = http.createServer(async (req, res) => {
  const clientIp = getClientIp(req);
  let urlObj;
  let pathname;
  try {
    urlObj = new URL(req.url, `http://${req.headers.host || 'localhost'}`);
    pathname = decodeURIComponent(urlObj.pathname);
  } catch (_) {
    return sendJson(req, res, 400, { error: 'URL inválida.' });
  }

  try {
    // --- Health check (Render / monitoramento) ---
    if (req.method === 'GET' && pathname === '/health') {
      return sendJson(req, res, 200, { ok: true, uptime: process.uptime() });
    }

    // --- SSE: Atualizações em tempo real ---
    if (req.method === 'GET' && pathname === '/api/events') {
      res.writeHead(200, {
        ...getSecurityHeaders(req),
        'Content-Type': 'text/event-stream; charset=utf-8',
        'Cache-Control': 'no-cache, no-transform',
        Connection: 'keep-alive',
        'X-Accel-Buffering': 'no'
      });
      res.write(`event: connected\ndata: ${JSON.stringify({ ok: true, time: Date.now() })}\n\n`);
      sseClients.add(res);
      const keepAlive = setInterval(() => {
        try {
          res.write(': ping\n\n');
        } catch (_) {
          clearInterval(keepAlive);
          sseClients.delete(res);
        }
      }, 25000);
      req.on('close', () => {
        clearInterval(keepAlive);
        sseClients.delete(res);
      });
      return;
    }

    // --- API: Informações públicas do evento e rede ---
    if (req.method === 'GET' && pathname === '/api/config') {
      return sendJson(req, res, 200, {
        settings: store.getPublicSettings(),
        network: getNetworkInfo(),
        stats: store.getStats()
      });
    }

    // --- API: Listar fotos ---
    if (req.method === 'GET' && pathname === '/api/photos') {
      const photos = store.getPhotos().map(serializePhoto);
      return sendJson(req, res, 200, {
        photos,
        network: getNetworkInfo(),
        settings: store.getPublicSettings()
      });
    }

    // --- API: Detalhes de uma foto ---
    const photoMatch = pathname.match(/^\/api\/photos\/([a-f0-9]+)$/i);
    if (req.method === 'GET' && photoMatch) {
      const photo = store.getPhotoById(photoMatch[1]);
      if (!photo) return sendJson(req, res, 404, { error: 'Foto não encontrada' });
      return sendJson(req, res, 200, {
        photo: serializePhoto(photo),
        settings: store.getPublicSettings(),
        network: getNetworkInfo()
      });
    }

    // --- API: Upload de foto (/capture ou /admin) via JSON base64 ou binário direto ---
    if (req.method === 'POST' && pathname === '/api/photos') {
      const rl = limiter.check(`upload:${clientIp}`, 30, 60 * 1000);
      if (!rl.allowed) {
        return sendJson(req, res, 429, { error: 'Muitos envios seguidos. Aguarde alguns segundos.' }, {
          'Retry-After': String(rl.retryAfterSec)
        });
      }

      const contentType = (req.headers['content-type'] || '').toLowerCase();
      let buffer;
      let originalName = `captura_${Date.now()}.jpg`;
      let source = 'capture';

      if (contentType.includes('application/json')) {
        const body = await readJsonBody(req, MAX_UPLOAD_BYTES);
        if (!body.imageData || typeof body.imageData !== 'string') {
          return sendJson(req, res, 400, { error: 'Imagem ausente no envio' });
        }
        const match = body.imageData.match(/^data:image\/[a-zA-Z0-9.+-]+;base64,(.+)$/);
        buffer = Buffer.from(match ? match[1] : body.imageData, 'base64');
        originalName = body.originalName || originalName;
        source = ['admin', 'hot-folder'].includes(body.source) ? body.source : 'capture';
      } else {
        buffer = await readBody(req, MAX_UPLOAD_BYTES);
        originalName = req.headers['x-file-name'] || originalName;
        source = ['admin', 'hot-folder'].includes(req.headers['x-photo-source'])
          ? req.headers['x-photo-source']
          : 'capture';
      }

      // Validação estrita por Magic Bytes (somente JPEG, PNG ou WebP reais)
      const detected = detectImageType(buffer);
      if (!buffer || buffer.length < 100 || !detected) {
        return sendJson(req, res, 400, {
          error: 'Arquivo rejeitado: envie apenas imagens reais JPEG, PNG ou WebP.'
        });
      }

      const { mimeType, ext } = detected;
      const hash = crypto.createHash('sha1').update(buffer).digest('hex').slice(0, 12);
      const filename = `cap_${Date.now()}_${hash}${ext}`;
      fs.writeFileSync(path.join(UPLOADS_DIR, filename), buffer);

      let remoteUrl = null;
      if (store.cloud.enabled) {
        try {
          remoteUrl = await store.cloud.uploadImage(filename, buffer, mimeType);
        } catch (cloudErr) {
          console.error('[CloudStorage] Erro ao enviar foto para Supabase Storage:', cloudErr.message);
        }
      }

      const photo = store.addPhoto({
        filename,
        originalName: sanitizeFilename(originalName, filename),
        mimeType,
        size: buffer.length,
        source,
        hash,
        remoteUrl
      });

      const serialized = serializePhoto(photo);
      broadcastEvent('photo:new', serialized);
      return sendJson(req, res, 201, { photo: serialized });
    }

    // --- API: Registrar Nome + WhatsApp para liberar download ---
    if (req.method === 'POST' && pathname === '/api/leads') {
      const rl = limiter.check(`lead:${clientIp}`, 20, 60 * 1000);
      if (!rl.allowed) {
        return sendJson(req, res, 429, { error: 'Muitas tentativas. Aguarde um instante.' }, {
          'Retry-After': String(rl.retryAfterSec)
        });
      }

      const body = await readJsonBody(req, 32 * 1024);
      const name = String(body.name || '').trim().slice(0, 100);
      const whatsapp = String(body.whatsapp || '').trim().slice(0, 30);
      const photoId = body.photoId ? String(body.photoId).trim().slice(0, 32) : null;

      if (name.length < 2) {
        return sendJson(req, res, 400, { error: 'Informe seu nome completo.' });
      }
      const digits = whatsapp.replace(/\D/g, '');
      if (digits.length < 10 || digits.length > 15) {
        return sendJson(req, res, 400, { error: 'Informe um número de WhatsApp válido com DDD.' });
      }
      if (photoId && !store.getPhotoById(photoId)) {
        return sendJson(req, res, 404, { error: 'Foto não encontrada.' });
      }

      const lead = store.addLead({ name, whatsapp, photoId });
      // LGPD: nunca transmitir dados pessoais (nome/WhatsApp) no canal SSE público
      broadcastEvent('lead:new', { hasNewLead: true, createdAt: lead.createdAt });

      return sendJson(req, res, 201, {
        ok: true,
        token: lead.token,
        downloadUrl: photoId ? `/api/photos/${photoId}/download?token=${lead.token}` : null
      });
    }

    // --- API: Download protegido de foto ---
    const downloadMatch = pathname.match(/^\/api\/photos\/([a-f0-9]+)\/download$/i);
    if (req.method === 'GET' && downloadMatch) {
      const rl = limiter.check(`dl:${clientIp}`, 60, 60 * 1000);
      if (!rl.allowed) {
        return sendJson(req, res, 429, { error: 'Limite de downloads temporário atingido.' });
      }

      const photoId = downloadMatch[1];
      const photo = store.getPhotoById(photoId);
      if (!photo) return sendJson(req, res, 404, { error: 'Foto não encontrada' });

      const token = urlObj.searchParams.get('token');
      const isAdmin = isAdminAuthorized(req);
      if (!isAdmin && !store.validateDownloadToken(photoId, token)) {
        return sendJson(req, res, 403, { error: 'Preencha Nome e WhatsApp para liberar o download.' });
      }

      store.incrementDownload(photoId);
      const filePath = path.join(UPLOADS_DIR, photo.filename);
      const safeName = `FOCCO_${photo.id}${path.extname(photo.filename) || '.jpg'}`;
      if (fs.existsSync(filePath)) {
        return sendFile(
          req,
          res,
          filePath,
          photo.mimeType,
          {
            'Content-Disposition': `attachment; filename="${safeName}"`,
            'Cache-Control': 'no-store'
          },
          true
        );
      }
      if (photo.remoteUrl) {
        const remoteRes = await fetch(photo.remoteUrl);
        if (remoteRes.ok) {
          const buf = Buffer.from(await remoteRes.arrayBuffer());
          res.writeHead(200, {
            ...getSecurityHeaders(req, true),
            'Content-Type': photo.mimeType || 'image/jpeg',
            'Content-Length': buf.length,
            'Content-Disposition': `attachment; filename="${safeName}"`,
            'Cache-Control': 'no-store'
          });
          res.end(buf);
          return;
        }
      }
      return sendJson(req, res, 404, { error: 'Arquivo da foto indisponível.' });
    }

    // --- API ADMIN: Login com proteção contra força bruta + Cookie HttpOnly ---
    if (req.method === 'POST' && pathname === '/api/admin/auth') {
      const rl = limiter.check(`login:${clientIp}`, 5, 15 * 60 * 1000);
      if (!rl.allowed) {
        return sendJson(
          req,
          res,
          429,
          { error: `Muitas tentativas incorretas. Tente novamente em ${Math.ceil(rl.retryAfterSec / 60)} min.` },
          { 'Retry-After': String(rl.retryAfterSec) }
        );
      }

      const body = await readJsonBody(req, 4096);
      const pin = String(body.pin || '');
      if (!store.verifyAdminPin(pin)) {
        return sendJson(req, res, 401, { error: 'PIN incorreto.' });
      }

      limiter.reset(`login:${clientIp}`);
      const sessionToken = sessions.create(clientIp);
      return sendJson(
        req,
        res,
        200,
        { ok: true },
        { 'Set-Cookie': buildSessionCookie(sessionToken, req, false) }
      );
    }

    // --- API ADMIN: Logout (revoga sessão e limpa cookie) ---
    if (req.method === 'POST' && pathname === '/api/admin/logout') {
      const token = getAdminToken(req);
      if (token) sessions.revoke(token);
      return sendJson(
        req,
        res,
        200,
        { ok: true },
        { 'Set-Cookie': buildSessionCookie('', req, true) }
      );
    }

    // --- API ADMIN: Dashboard completo ---
    if (req.method === 'GET' && pathname === '/api/admin/dashboard') {
      if (!isAdminAuthorized(req)) {
        return sendJson(req, res, 401, { error: 'Não autorizado' });
      }
      return sendJson(req, res, 200, {
        settings: store.getSettings(),
        network: getNetworkInfo(),
        hotFolder: hotFolder.getStatus(),
        storage: {
          mode: store.cloud.enabled ? 'supabase' : 'local',
          persistent: store.cloud.enabled
        },
        security: {
          pinHashed: true,
          httpOnlySession: true,
          magicBytesValidation: true,
          rateLimiting: true
        },
        stats: store.getStats(),
        photos: store.getPhotos().map(serializePhoto),
        leads: store.getLeads().map(({ token, ...safeLead }) => safeLead)
      });
    }

    // --- API ADMIN: Atualizar configurações ---
    if (req.method === 'PUT' && pathname === '/api/admin/settings') {
      if (!isAdminAuthorized(req)) {
        return sendJson(req, res, 401, { error: 'Não autorizado' });
      }
      const prevFolder = store.getSettings().hotFolderPath;
      const body = await readJsonBody(req, 32 * 1024);
      let updated;
      try {
        updated = store.updateSettings(body);
      } catch (validationErr) {
        return sendJson(req, res, 400, { error: validationErr.message });
      }

      if (updated.hotFolderPath !== prevFolder || !hotFolder.getStatus().active) {
        hotFolder.start(updated.hotFolderPath);
      }

      broadcastEvent('config:updated', {
        settings: store.getPublicSettings(),
        network: getNetworkInfo()
      });

      return sendJson(req, res, 200, {
        settings: updated,
        network: getNetworkInfo(),
        hotFolder: hotFolder.getStatus()
      });
    }

    // --- API ADMIN: Forçar varredura da Hot Folder ---
    if (req.method === 'POST' && pathname === '/api/admin/hotfolder/scan') {
      if (!isAdminAuthorized(req)) {
        return sendJson(req, res, 401, { error: 'Não autorizado' });
      }
      hotFolder.scanFolder();
      return sendJson(req, res, 200, { ok: true, hotFolder: hotFolder.getStatus() });
    }

    // --- API ADMIN: Deletar foto ---
    const adminPhotoDelete = pathname.match(/^\/api\/admin\/photos\/([a-f0-9]+)$/i);
    if (req.method === 'DELETE' && adminPhotoDelete) {
      if (!isAdminAuthorized(req)) {
        return sendJson(req, res, 401, { error: 'Não autorizado' });
      }
      const removed = store.deletePhoto(adminPhotoDelete[1]);
      if (!removed) return sendJson(req, res, 404, { error: 'Foto não encontrada' });
      broadcastEvent('photo:deleted', { id: removed.id });
      return sendJson(req, res, 200, { ok: true, id: removed.id });
    }

    // --- API ADMIN: Limpar todas as fotos ---
    if (req.method === 'DELETE' && pathname === '/api/admin/photos') {
      if (!isAdminAuthorized(req)) {
        return sendJson(req, res, 401, { error: 'Não autorizado' });
      }
      store.clearAllPhotos();
      broadcastEvent('photos:cleared', {});
      return sendJson(req, res, 200, { ok: true });
    }

    // --- API ADMIN: Exportar WhatsApps em CSV (anti-Formula Injection + sessão HttpOnly) ---
    if (req.method === 'GET' && pathname === '/api/admin/leads.csv') {
      if (!isAdminAuthorized(req)) {
        return sendJson(req, res, 401, { error: 'Não autorizado' });
      }
      const leads = store.getLeads();
      const header = ['ID', 'Nome', 'WhatsApp', 'WhatsApp_Digitos', 'Foto_ID', 'Data_Hora'];
      const rows = leads.map((l) =>
        [
          csvSafeCell(l.id),
          csvSafeCell(l.name),
          csvSafeCell(l.whatsapp),
          csvSafeCell(l.whatsappDigits),
          csvSafeCell(l.photoId || ''),
          csvSafeCell(l.createdAt)
        ].join(',')
      );

      // BOM UTF-8 para compatibilidade perfeita com Excel em português
      const csv = '\uFEFF' + [header.join(','), ...rows].join('\r\n');
      const slug = (store.getSettings().eventName || 'evento')
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-|-$/g, '')
        .slice(0, 60);
      res.writeHead(200, {
        ...getSecurityHeaders(req),
        'Content-Type': 'text/csv; charset=utf-8',
        'Content-Disposition': `attachment; filename="focco-leads-${slug || 'evento'}.csv"`,
        'Cache-Control': 'no-store'
      });
      res.end(csv);
      return;
    }

    // --- Arquivos de imagem enviados (sandboxed CSP + nosniff) ---
    if (req.method === 'GET' && pathname.startsWith('/uploads/')) {
      const safeFilename = path.basename(pathname.slice('/uploads/'.length));
      const fullPath = path.join(UPLOADS_DIR, safeFilename);
      const ext = path.extname(safeFilename).toLowerCase();
      return sendFile(
        req,
        res,
        fullPath,
        STATIC_MIME[ext] || 'image/jpeg',
        { 'Cache-Control': 'public, max-age=31536000, immutable' },
        true
      );
    }

    // --- Rotas de páginas HTML ---
    const pageRoutes = {
      '/': 'index.html',
      '/live': 'live.html',
      '/capture': 'capture.html',
      '/gallery': 'gallery.html',
      '/admin': 'admin.html'
    };

    if (req.method === 'GET' && pageRoutes[pathname]) {
      return sendFile(req, res, path.join(PUBLIC_DIR, pageRoutes[pathname]), 'text/html; charset=utf-8', {
        'Cache-Control': 'no-cache'
      });
    }

    if (req.method === 'GET' && /^\/p\/[a-f0-9]+$/i.test(pathname)) {
      return sendFile(req, res, path.join(PUBLIC_DIR, 'photo.html'), 'text/html; charset=utf-8', {
        'Cache-Control': 'no-cache'
      });
    }

    // --- Arquivos estáticos em /public ---
    if (req.method === 'GET') {
      const cleanRel = path.normalize(pathname).replace(/^(\.\.[/\\])+/, '');
      const fullPath = path.join(PUBLIC_DIR, cleanRel);
      if (fullPath.startsWith(PUBLIC_DIR) && fs.existsSync(fullPath) && fs.statSync(fullPath).isFile()) {
        const ext = path.extname(fullPath).toLowerCase();
        return sendFile(req, res, fullPath, STATIC_MIME[ext] || 'application/octet-stream', {
          'Cache-Control': 'no-cache'
        });
      }
    }

    res.writeHead(404, { ...getSecurityHeaders(req), 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('Página não encontrada');
  } catch (err) {
    if (err.message === 'PAYLOAD_TOO_LARGE') {
      return sendJson(req, res, 413, { error: 'Arquivo muito grande (limite de 25MB).' });
    }
    if (err instanceof SyntaxError) {
      return sendJson(req, res, 400, { error: 'JSON malformado na requisição.' });
    }
    console.error('[Server] Erro:', err);
    sendJson(req, res, 500, { error: 'Erro interno do servidor.' });
  }
});

(async () => {
  await store.initCloud();
  server.listen(PORT, HOST, () => {
    const net = getNetworkInfo();
    console.log('==============================================================');
    console.log('  FOCCO — Plataforma de Fotos em Tempo Real (NyxCipher Tech)');
    console.log('==============================================================');
    console.log(`  Local:          http://localhost:${PORT}`);
    console.log(`  Wi-Fi LAN:      ${net.localBaseUrl}`);
    if (net.interfaces.length > 1) {
      console.log('  Outras interfaces detectadas:');
      for (const iface of net.interfaces) {
        console.log(`    - http://${iface.address}:${PORT} (${iface.interface}${iface.isVirtual ? ', virtual' : ''})`);
      }
    }
    console.log(`  URL Ativa:      ${net.activeBaseUrl} (Modo: ${net.mode.toUpperCase()})`);
    console.log(`  Armazenamento:  ${store.cloud.enabled ? 'SUPABASE (Nuvem Permanente)' : 'DISCO LOCAL'}`);
    console.log(`  Hot Folder:     ${store.getSettings().hotFolderPath}`);
    console.log('--------------------------------------------------------------');
    console.log(`  Tela Ao Vivo:   ${net.activeBaseUrl}/live`);
    console.log(`  Captura:        ${net.activeBaseUrl}/capture`);
    console.log(`  Galeria:        ${net.activeBaseUrl}/gallery`);
    console.log(`  Painel Admin:   ${net.activeBaseUrl}/admin`);
    console.log('==============================================================');
  });
})();
