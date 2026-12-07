/**
 * Utilitários compartilhados NyxCipher Technology
 */
(function (global) {
  'use strict';

  const LOGO_SVG = `
    <svg class="nyx-logo-mark" viewBox="0 0 64 64" fill="none" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">
      <defs>
        <linearGradient id="nyxGrad" x1="0" y1="0" x2="64" y2="64" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stop-color="#00E5FF"/>
          <stop offset="100%" stop-color="#7C4DFF"/>
        </linearGradient>
      </defs>
      <rect x="3" y="3" width="58" height="58" rx="16" fill="#0B101B" stroke="url(#nyxGrad)" stroke-width="2.5"/>
      <path d="M18 45V19L33 38V19" stroke="url(#nyxGrad)" stroke-width="3.6" stroke-linecap="round" stroke-linejoin="round"/>
      <path d="M46 21C41 19 36 22 36 32C36 42 41 45 46 43" stroke="#F4F7FB" stroke-width="3.4" stroke-linecap="round"/>
      <circle cx="46" cy="32" r="3" fill="#00E5FF"/>
    </svg>
  `;

  const FOCCO_LOGO_HTML = `<img class="focco-logo-header" src="/img/focco-logo.jpg" alt="FOCCO — Formação de Células Cooperativas">`;

  function renderHeader(activePath) {
    const el = document.getElementById('nyx-header');
    if (!el) return;
    const links = [
      { href: '/', label: 'Início' },
      { href: '/live', label: 'Ao Vivo' },
      { href: '/capture', label: 'Capturar' },
      { href: '/gallery', label: 'Galeria' },
      { href: '/admin', label: 'Admin' }
    ];
    el.className = 'nyx-header';
    el.innerHTML = `
      <a class="nyx-brand" href="/" title="FlashDrop — FOCCO">
        ${FOCCO_LOGO_HTML}
        <span class="nyx-brand-text" style="border-left:1px solid var(--border-subtle); padding-left:12px;">
          <span class="nyx-brand-name">FlashDrop</span>
          <span class="nyx-brand-sub">NyxCipher Tech</span>
        </span>
      </a>
      <nav class="nyx-nav">
        ${links
          .map(
            (l) =>
              `<a class="nyx-nav-link ${activePath === l.href ? 'active' : ''}" href="${l.href}">${l.label}</a>`
          )
          .join('')}
      </nav>
    `;
  }

  function showToast(message, duration = 3000) {
    let toast = document.getElementById('nyx-toast');
    if (!toast) {
      toast = document.createElement('div');
      toast.id = 'nyx-toast';
      toast.className = 'toast';
      document.body.appendChild(toast);
    }
    toast.textContent = message;
    toast.classList.add('show');
    clearTimeout(toast._timer);
    toast._timer = setTimeout(() => toast.classList.remove('show'), duration);
  }

  function formatTime(iso) {
    if (!iso) return '';
    try {
      const d = new Date(iso);
      return d.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit', second: '2-digit' });
    } catch (_) {
      return '';
    }
  }

  function formatDateTime(iso) {
    if (!iso) return '';
    try {
      const d = new Date(iso);
      return d.toLocaleString('pt-BR', {
        day: '2-digit',
        month: '2-digit',
        year: 'numeric',
        hour: '2-digit',
        minute: '2-digit'
      });
    } catch (_) {
      return '';
    }
  }

  function formatWhatsAppMask(value) {
    const digits = String(value || '').replace(/\D/g, '').slice(0, 13);
    if (digits.length <= 2) return digits;
    if (digits.length <= 6) return `(${digits.slice(0, 2)}) ${digits.slice(2)}`;
    if (digits.length <= 10) return `(${digits.slice(0, 2)}) ${digits.slice(2, 6)}-${digits.slice(6)}`;
    if (digits.length === 11) return `(${digits.slice(0, 2)}) ${digits.slice(2, 7)}-${digits.slice(7)}`;
    return `+${digits.slice(0, 2)} (${digits.slice(2, 4)}) ${digits.slice(4, 9)}-${digits.slice(9)}`;
  }

  function sourceLabel(source) {
    if (source === 'hot-folder') return 'Câmera Pro (Hot Folder)';
    if (source === 'admin') return 'Upload Admin';
    return 'Celular / Webcam';
  }

  function escapeHtml(str) {
    return String(str == null ? '' : str)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function connectEvents(handlers = {}) {
    let es = null;
    let retryTimer = null;

    function open() {
      es = new EventSource('/api/events');
      es.addEventListener('connected', () => {
        if (handlers.onConnect) handlers.onConnect();
      });
      es.addEventListener('photo:new', (e) => {
        if (handlers.onPhotoNew) handlers.onPhotoNew(JSON.parse(e.data));
      });
      es.addEventListener('photo:deleted', (e) => {
        if (handlers.onPhotoDeleted) handlers.onPhotoDeleted(JSON.parse(e.data));
      });
      es.addEventListener('photos:cleared', () => {
        if (handlers.onPhotosCleared) handlers.onPhotosCleared();
      });
      es.addEventListener('config:updated', (e) => {
        if (handlers.onConfigUpdated) handlers.onConfigUpdated(JSON.parse(e.data));
      });
      es.addEventListener('lead:new', (e) => {
        if (handlers.onLeadNew) handlers.onLeadNew(JSON.parse(e.data));
      });
      es.onerror = () => {
        if (handlers.onDisconnect) handlers.onDisconnect();
        es.close();
        clearTimeout(retryTimer);
        retryTimer = setTimeout(open, 2500);
      };
    }

    open();
    return {
      close() {
        clearTimeout(retryTimer);
        if (es) es.close();
      }
    };
  }

  global.NyxApp = {
    LOGO_SVG,
    renderHeader,
    showToast,
    formatTime,
    formatDateTime,
    formatWhatsAppMask,
    sourceLabel,
    escapeHtml,
    connectEvents
  };
})(window);
