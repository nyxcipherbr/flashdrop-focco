(function () {
  'use strict';

  NyxApp.renderHeader('/gallery');

  const els = {
    eventName: document.getElementById('gal-event-name'),
    eventSub: document.getElementById('gal-event-sub'),
    count: document.getElementById('gal-count'),
    empty: document.getElementById('gal-empty'),
    grid: document.getElementById('gal-grid')
  };

  let photos = [];

  function render() {
    els.count.textContent = `${photos.length} ${photos.length === 1 ? 'foto' : 'fotos'}`;
    if (!photos.length) {
      els.empty.style.display = 'block';
      els.grid.innerHTML = '';
      return;
    }
    els.empty.style.display = 'none';
    els.grid.innerHTML = photos
      .map(
        (p) => `
        <a class="gallery-item" href="/p/${p.id}">
          <div class="gallery-img-box">
            <img src="${p.imageUrl}" alt="Foto do evento" loading="lazy">
          </div>
          <div class="gallery-meta">
            <span>${NyxApp.escapeHtml(NyxApp.formatTime(p.createdAt))}</span>
            <span style="color:var(--accent-cyan); font-weight:700;">Baixar &rarr;</span>
          </div>
        </a>
      `
      )
      .join('');
  }

  async function init() {
    const res = await fetch('/api/photos');
    const data = await res.json();
    photos = data.photos || [];
    if (data.settings) {
      els.eventName.textContent = data.settings.eventName || 'Galeria do Evento';
      els.eventSub.textContent =
        data.settings.eventSubtitle ||
        'Clique em qualquer foto para visualizar e fazer o download em alta resolução.';
    }
    render();
  }

  NyxApp.connectEvents({
    onPhotoNew(photo) {
      if (!photos.some((p) => p.id === photo.id)) {
        photos.unshift(photo);
        render();
        NyxApp.showToast('Nova foto adicionada à galeria!');
      }
    },
    onPhotoDeleted({ id }) {
      photos = photos.filter((p) => p.id !== id);
      render();
    },
    onPhotosCleared() {
      photos = [];
      render();
    },
    onConfigUpdated({ settings }) {
      if (settings) {
        els.eventName.textContent = settings.eventName || 'Galeria do Evento';
        els.eventSub.textContent = settings.eventSubtitle || els.eventSub.textContent;
      }
    }
  });

  init();
})();
