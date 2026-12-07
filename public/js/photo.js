(function () {
  'use strict';

  NyxApp.renderHeader('/gallery');

  const pathMatch = window.location.pathname.match(/^\/p\/([a-f0-9]+)$/i);
  const photoId = pathMatch ? pathMatch[1] : null;

  const els = {
    notFound: document.getElementById('photo-not-found'),
    content: document.getElementById('photo-content'),
    eventBadge: document.getElementById('photo-event-badge'),
    img: document.getElementById('photo-img'),
    source: document.getElementById('photo-source'),
    date: document.getElementById('photo-date'),
    leadIntro: document.getElementById('lead-intro'),
    leadForm: document.getElementById('lead-form'),
    nameInput: document.getElementById('lead-name'),
    whatsappInput: document.getElementById('lead-whatsapp'),
    errorBox: document.getElementById('lead-error'),
    btnUnlock: document.getElementById('btn-unlock'),
    unlockedBox: document.getElementById('download-unlocked'),
    btnDownload: document.getElementById('btn-download-file')
  };

  // Preenche nome/whatsapp salvos localmente para facilitar novas fotos do mesmo convidado
  try {
    const saved = JSON.parse(localStorage.getItem('nyx_guest') || 'null');
    if (saved) {
      if (saved.name) els.nameInput.value = saved.name;
      if (saved.whatsapp) els.whatsappInput.value = saved.whatsapp;
    }
  } catch (_) {}

  els.whatsappInput.addEventListener('input', (e) => {
    e.target.value = NyxApp.formatWhatsAppMask(e.target.value);
  });

  function showUnlocked(downloadUrl) {
    els.leadForm.style.display = 'none';
    els.unlockedBox.style.display = 'flex';
    els.btnDownload.href = downloadUrl;
  }

  async function init() {
    if (!photoId) {
      els.notFound.style.display = 'block';
      return;
    }
    try {
      const res = await fetch(`/api/photos/${photoId}`);
      if (!res.ok) {
        els.notFound.style.display = 'block';
        return;
      }
      const data = await res.json();
      els.content.style.display = 'grid';
      els.img.src = data.photo.imageUrl;
      els.source.textContent = NyxApp.sourceLabel(data.photo.source);
      els.date.textContent = NyxApp.formatDateTime(data.photo.createdAt);
      if (data.settings && data.settings.eventName) {
        els.eventBadge.textContent = data.settings.eventName;
      }

      // Se o admin desativou a obrigatoriedade de cadastro, libera direto
      if (data.settings && data.settings.requireLead === false) {
        els.leadIntro.textContent = 'Download liberado diretamente pelo organizador do evento.';
        showUnlocked(`/api/photos/${photoId}/download`);
      }
    } catch (_) {
      els.notFound.style.display = 'block';
    }
  }

  els.leadForm.addEventListener('submit', async (e) => {
    e.preventDefault();
    els.errorBox.style.display = 'none';
    const name = els.nameInput.value.trim();
    const whatsapp = els.whatsappInput.value.trim();

    els.btnUnlock.disabled = true;
    els.btnUnlock.textContent = 'Validando...';

    try {
      const res = await fetch('/api/leads', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name, whatsapp, photoId })
      });
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || 'Não foi possível liberar o download.');
      }

      try {
        localStorage.setItem('nyx_guest', JSON.stringify({ name, whatsapp }));
      } catch (_) {}

      showUnlocked(data.downloadUrl);
      NyxApp.showToast('Download liberado! Clique para salvar sua foto.');
    } catch (err) {
      els.errorBox.textContent = err.message;
      els.errorBox.style.display = 'block';
    } finally {
      els.btnUnlock.disabled = false;
      els.btnUnlock.textContent = 'Liberar Download';
    }
  });

  init();
})();
