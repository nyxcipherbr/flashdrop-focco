(function () {
  'use strict';

  const state = {
    photos: [],
    currentIndex: 0,
    settings: {},
    network: {},
    idleTimer: null
  };

  const els = {
    eventName: document.getElementById('live-event-name'),
    eventSub: document.getElementById('live-event-sub'),
    ssePill: document.getElementById('live-sse-pill'),
    modePill: document.getElementById('live-mode-pill'),
    counter: document.getElementById('live-counter'),
    photoBg: document.getElementById('live-photo-bg'),
    photoImg: document.getElementById('live-photo-img'),
    photoOverlay: document.getElementById('live-photo-overlay'),
    photoSource: document.getElementById('live-photo-source'),
    photoTime: document.getElementById('live-photo-time'),
    empty: document.getElementById('live-empty'),
    qrBox: document.getElementById('live-qr-box'),
    qrUrl: document.getElementById('live-qr-url'),
    qrTag: document.getElementById('live-qr-tag'),
    qrTitle: document.getElementById('live-qr-title'),
    qrDesc: document.getElementById('live-qr-desc'),
    filmstrip: document.getElementById('live-filmstrip'),
    btnFullscreen: document.getElementById('btn-fullscreen')
  };

  function updateHeaderMeta() {
    els.eventName.textContent = state.settings.eventName || 'NyxCipher Experience';
    els.eventSub.textContent = state.settings.eventSubtitle || 'Cobertura Fotográfica em Tempo Real';
    els.counter.textContent = `${state.photos.length} ${state.photos.length === 1 ? 'FOTO' : 'FOTOS'}`;

    const isOnline = state.network.mode === 'online' && state.network.publicUrl;
    els.modePill.className = isOnline ? 'pill pill-online' : 'pill pill-offline';
    els.modePill.textContent = isOnline
      ? 'MODO ONLINE'
      : `WI-FI LOCAL • ${state.network.primaryIp || 'LAN'}`;
  }

  function renderQR(url, isGalleryFallback) {
    els.qrBox.innerHTML = NyxQR.toSVG(url, { quiet: 3 });
    els.qrUrl.textContent = url;
    if (isGalleryFallback) {
      els.qrTag.textContent = 'Galeria do Evento';
      els.qrTitle.textContent = 'Acesse a Galeria';
      els.qrDesc.textContent = 'Escaneie para acompanhar todas as fotos assim que forem tiradas.';
    } else {
      els.qrTag.textContent = 'Baixe esta foto';
      els.qrTitle.textContent = 'Escaneie o QR Code';
      els.qrDesc.textContent = 'Aponte a câmera do celular para baixar esta foto em alta resolução.';
    }
  }

  function renderCurrent() {
    updateHeaderMeta();
    const baseUrl = state.network.activeBaseUrl || window.location.origin;

    if (!state.photos.length) {
      els.empty.style.display = 'block';
      els.photoImg.style.display = 'none';
      els.photoOverlay.style.display = 'none';
      els.photoBg.style.backgroundImage = 'none';
      renderQR(`${baseUrl}/gallery`, true);
      els.filmstrip.innerHTML = '';
      return;
    }

    if (state.currentIndex >= state.photos.length) state.currentIndex = 0;
    const photo = state.photos[state.currentIndex];

    els.empty.style.display = 'none';
    els.photoImg.style.display = 'block';
    els.photoOverlay.style.display = 'flex';

    // Reinicia animação suave de entrada
    els.photoImg.style.animation = 'none';
    void els.photoImg.offsetWidth;
    els.photoImg.style.animation = '';

    els.photoImg.src = photo.imageUrl;
    els.photoBg.style.backgroundImage = `url("${photo.imageUrl}")`;
    els.photoSource.textContent = NyxApp.sourceLabel(photo.source);
    els.photoTime.textContent = NyxApp.formatTime(photo.createdAt);

    const shareUrl = `${baseUrl}/p/${photo.id}`;
    renderQR(shareUrl, false);
    renderFilmstrip();
  }

  function renderFilmstrip() {
    const visible = state.photos.slice(0, 18);
    els.filmstrip.innerHTML = visible
      .map(
        (p, idx) => `
        <button class="live-thumb ${idx === state.currentIndex ? 'active' : ''}" data-index="${idx}" title="Ver foto ${p.id}">
          <img src="${p.imageUrl}" alt="Miniatura">
        </button>
      `
      )
      .join('');

    els.filmstrip.querySelectorAll('.live-thumb').forEach((btn) => {
      btn.addEventListener('click', () => {
        state.currentIndex = Number(btn.dataset.index);
        renderCurrent();
        resetAutoAdvance();
      });
    });
  }

  function resetAutoAdvance() {
    clearInterval(state.idleTimer);
    const sec = Number(state.settings.autoAdvanceSeconds || 0);
    if (sec > 0) {
      state.idleTimer = setInterval(() => {
        if (state.photos.length > 1) {
          state.currentIndex = (state.currentIndex + 1) % Math.min(state.photos.length, 12);
          renderCurrent();
        }
      }, sec * 1000);
    }
  }

  async function init() {
    const res = await fetch('/api/photos');
    const data = await res.json();
    state.photos = data.photos || [];
    state.settings = data.settings || {};
    state.network = data.network || {};
    state.currentIndex = 0;
    renderCurrent();
    resetAutoAdvance();
  }

  NyxApp.connectEvents({
    onConnect() {
      els.ssePill.className = 'pill pill-live';
      els.ssePill.innerHTML = '<span class="dot dot-pulse"></span> AO VIVO';
    },
    onDisconnect() {
      els.ssePill.className = 'pill pill-warn';
      els.ssePill.innerHTML = '<span class="dot"></span> RECONECTANDO';
    },
    onPhotoNew(photo) {
      if (!state.photos.some((p) => p.id === photo.id)) {
        state.photos.unshift(photo);
      }
      state.currentIndex = 0;
      renderCurrent();
      resetAutoAdvance();
      NyxApp.showToast('Nova foto recebida ao vivo!');
    },
    onPhotoDeleted({ id }) {
      state.photos = state.photos.filter((p) => p.id !== id);
      if (state.currentIndex >= state.photos.length) state.currentIndex = 0;
      renderCurrent();
    },
    onPhotosCleared() {
      state.photos = [];
      state.currentIndex = 0;
      renderCurrent();
    },
    onConfigUpdated(payload) {
      state.settings = payload.settings || state.settings;
      state.network = payload.network || state.network;
      renderCurrent();
      resetAutoAdvance();
    }
  });

  els.btnFullscreen.addEventListener('click', () => {
    if (!document.fullscreenElement) {
      document.documentElement.requestFullscreen().catch(() => {});
    } else {
      document.exitFullscreen().catch(() => {});
    }
  });

  init();
})();
