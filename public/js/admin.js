(function () {
  'use strict';

  NyxApp.renderHeader('/admin');

  let isAuthenticated = false;
  let dashboard = null;
  let selectedMode = 'offline';

  const els = {
    loginSection: document.getElementById('admin-login'),
    appSection: document.getElementById('admin-app'),
    loginForm: document.getElementById('login-form'),
    loginPin: document.getElementById('login-pin'),
    loginError: document.getElementById('login-error'),

    activeUrlLine: document.getElementById('admin-active-url-line'),
    storageBadge: document.getElementById('admin-storage-badge'),
    modeBadge: document.getElementById('admin-mode-badge'),
    btnLogout: document.getElementById('btn-logout'),
    btnExportTop: document.getElementById('btn-export-csv-top'),
    btnExport: document.getElementById('btn-export-csv'),

    statTotalPhotos: document.getElementById('stat-total-photos'),
    statHfPhotos: document.getElementById('stat-hotfolder-photos'),
    statCapPhotos: document.getElementById('stat-capture-photos'),
    statUniqueWa: document.getElementById('stat-unique-wa'),
    statDownloads: document.getElementById('stat-downloads'),

    formEvent: document.getElementById('form-event'),
    cfgEventName: document.getElementById('cfg-eventName'),
    cfgEventSubtitle: document.getElementById('cfg-eventSubtitle'),
    cfgEventDate: document.getElementById('cfg-eventDate'),
    cfgAutoAdvance: document.getElementById('cfg-autoAdvance'),
    cfgHotFolderPath: document.getElementById('cfg-hotFolderPath'),
    cfgRequireLead: document.getElementById('cfg-requireLead'),
    cfgAdminPin: document.getElementById('cfg-adminPin'),
    hfStatusPill: document.getElementById('hf-status-pill'),
    hfStatusDetail: document.getElementById('hf-status-detail'),
    btnScanHf: document.getElementById('btn-scan-hf'),

    modeCardOffline: document.getElementById('mode-card-offline'),
    modeCardOnline: document.getElementById('mode-card-online'),
    cfgLocalIp: document.getElementById('cfg-localIp'),
    cfgPublicUrl: document.getElementById('cfg-publicUrl'),
    btnSaveNetwork: document.getElementById('btn-save-network'),
    qrGrid: document.getElementById('admin-qr-grid'),

    uploadInput: document.getElementById('admin-upload-input'),
    btnClearPhotos: document.getElementById('btn-clear-photos'),
    photosEmpty: document.getElementById('admin-photos-empty'),
    photosGrid: document.getElementById('admin-photos-grid'),

    leadsSearch: document.getElementById('leads-search'),
    leadsTbody: document.getElementById('leads-tbody')
  };

  // Limpa qualquer resquício antigo de PIN em sessionStorage
  try {
    sessionStorage.removeItem('nyx_admin_pin');
  } catch (_) {}

  // Tabs
  document.querySelectorAll('.tab-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      document.querySelectorAll('.tab-btn').forEach((b) => b.classList.remove('active'));
      document.querySelectorAll('.tab-panel').forEach((p) => p.classList.remove('active'));
      btn.classList.add('active');
      document.getElementById(btn.dataset.tab).classList.add('active');
    });
  });

  function selectModeUI(mode) {
    selectedMode = mode === 'online' ? 'online' : 'offline';
    els.modeCardOffline.classList.toggle('selected', selectedMode === 'offline');
    els.modeCardOnline.classList.toggle('selected', selectedMode === 'online');
  }

  els.modeCardOffline.addEventListener('click', () => selectModeUI('offline'));
  els.modeCardOnline.addEventListener('click', () => selectModeUI('online'));

  async function loadDashboard() {
    const res = await fetch('/api/admin/dashboard', { credentials: 'same-origin' });
    if (res.status === 401) {
      isAuthenticated = false;
      els.appSection.style.display = 'none';
      els.loginSection.style.display = 'block';
      return false;
    }
    isAuthenticated = true;
    dashboard = await res.json();
    els.loginSection.style.display = 'none';
    els.appSection.style.display = 'block';
    renderDashboard();
    return true;
  }

  function renderDashboard() {
    if (!dashboard) return;
    const { settings, network, hotFolder, storage, stats, photos, leads } = dashboard;

    if (els.storageBadge && storage) {
      els.storageBadge.className = storage.persistent ? 'pill pill-live' : 'pill pill-offline';
      els.storageBadge.textContent = storage.persistent
        ? 'Nuvem Permanente (Supabase)'
        : 'Armazenamento Local';
    }

    els.statTotalPhotos.textContent = stats.totalPhotos;
    els.statHfPhotos.textContent = stats.hotFolderPhotos;
    els.statCapPhotos.textContent = stats.capturePhotos;
    els.statUniqueWa.textContent = stats.uniqueWhatsapps;
    els.statDownloads.textContent = stats.totalDownloads;

    const isOnline = network.mode === 'online' && network.publicUrl;
    els.modeBadge.className = isOnline ? 'pill pill-online' : 'pill pill-offline';
    els.modeBadge.textContent = isOnline ? 'Modo Online (URL Pública)' : `Modo Offline • ${network.primaryIp}`;
    els.activeUrlLine.textContent = `URL ativa nos QR Codes: ${network.activeBaseUrl}`;

    // Form Evento
    els.cfgEventName.value = settings.eventName || '';
    els.cfgEventSubtitle.value = settings.eventSubtitle || '';
    els.cfgEventDate.value = settings.eventDate || '';
    els.cfgAutoAdvance.value = settings.autoAdvanceSeconds != null ? settings.autoAdvanceSeconds : 12;
    els.cfgHotFolderPath.value = settings.hotFolderPath || '';
    els.cfgRequireLead.value = settings.requireLead === false ? 'false' : 'true';
    els.cfgAdminPin.value = '';

    els.hfStatusPill.className = hotFolder.active ? 'pill pill-live' : 'pill pill-warn';
    els.hfStatusPill.textContent = hotFolder.active ? 'Monitorando Hot Folder' : 'Inativo';
    els.hfStatusDetail.textContent = hotFolder.lastError
      ? `Erro: ${hotFolder.lastError}`
      : `Pasta ativa: ${hotFolder.folderPath} • Importadas nesta sessão: ${hotFolder.ingestedCount}`;

    // Rede
    selectModeUI(settings.mode);
    els.cfgPublicUrl.value = settings.publicUrl || '';
    const ifaces = network.interfaces || [];
    els.cfgLocalIp.innerHTML = ifaces.length
      ? ifaces
          .map(
            (i) =>
              `<option value="${NyxApp.escapeHtml(i.address)}" ${
                i.address === network.primaryIp ? 'selected' : ''
              }>${NyxApp.escapeHtml(i.address)} (${NyxApp.escapeHtml(i.interface)})</option>`
          )
          .join('')
      : '<option value="127.0.0.1">127.0.0.1 (Localhost)</option>';

    // QR Codes rápidos
    const qrItems = [
      { title: 'Tela Ao Vivo (Telão)', path: '/live' },
      { title: 'Captura Mobile / Tablet', path: '/capture' },
      { title: 'Galeria dos Convidados', path: '/gallery' }
    ];
    els.qrGrid.innerHTML = qrItems
      .map((item) => {
        const full = `${network.activeBaseUrl}${item.path}`;
        return `
          <div class="card" style="padding:18px; text-align:center; display:flex; flex-direction:column; align-items:center; gap:10px;">
            <strong>${item.title}</strong>
            <div class="qr-frame" style="width:148px; height:148px;">${NyxQR.toSVG(full, { quiet: 3 })}</div>
            <div class="live-url-chip" style="font-size:0.72rem;">${NyxApp.escapeHtml(full)}</div>
            <a href="${item.path}" target="_blank" class="btn btn-sm btn-ghost">Abrir</a>
          </div>
        `;
      })
      .join('');

    renderPhotos(photos);
    renderLeads(leads);
  }

  function renderPhotos(photos) {
    if (!photos.length) {
      els.photosEmpty.style.display = 'block';
      els.photosGrid.innerHTML = '';
      return;
    }
    els.photosEmpty.style.display = 'none';
    els.photosGrid.innerHTML = photos
      .map(
        (p) => `
        <div class="gallery-item">
          <a class="gallery-img-box" href="/p/${p.id}" target="_blank">
            <img src="${p.imageUrl}" alt="Foto ${p.id}" loading="lazy">
          </a>
          <div style="padding:12px; display:flex; flex-direction:column; gap:8px;">
            <div style="display:flex; justify-content:space-between; font-size:0.78rem; color:var(--text-secondary);">
              <span>${NyxApp.escapeHtml(NyxApp.sourceLabel(p.source))}</span>
              <span>${p.downloads || 0} dl</span>
            </div>
            <div style="display:flex; justify-content:space-between; align-items:center; gap:8px;">
              <a href="/p/${p.id}" target="_blank" class="btn btn-sm btn-ghost">Abrir /p/${p.id}</a>
              <button class="btn btn-sm btn-danger" data-delete-id="${p.id}">Excluir</button>
            </div>
          </div>
        </div>
      `
      )
      .join('');

    els.photosGrid.querySelectorAll('[data-delete-id]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const id = btn.dataset.deleteId;
        if (!confirm('Deseja excluir esta foto permanentemente?')) return;
        const res = await fetch(`/api/admin/photos/${id}`, {
          method: 'DELETE',
          credentials: 'same-origin'
        });
        if (res.ok) {
          NyxApp.showToast('Foto excluída.');
          loadDashboard();
        }
      });
    });
  }

  function renderLeads(leads) {
    const q = (els.leadsSearch.value || '').trim().toLowerCase();
    const filtered = q
      ? leads.filter(
          (l) =>
            (l.name || '').toLowerCase().includes(q) ||
            (l.whatsapp || '').toLowerCase().includes(q) ||
            (l.whatsappDigits || '').includes(q)
        )
      : leads;

    if (!filtered.length) {
      els.leadsTbody.innerHTML =
        '<tr><td colspan="4" style="text-align:center; color:var(--text-secondary); padding:28px;">Nenhum contato coletado ainda.</td></tr>';
      return;
    }

    els.leadsTbody.innerHTML = filtered
      .map(
        (l) => `
        <tr>
          <td><strong>${NyxApp.escapeHtml(l.name)}</strong></td>
          <td style="font-family:var(--font-mono); color:var(--accent-cyan);">${NyxApp.escapeHtml(l.whatsapp)}</td>
          <td>${
            l.photoId
              ? `<a href="/p/${NyxApp.escapeHtml(l.photoId)}" target="_blank" style="color:#c4b5fd;">/p/${NyxApp.escapeHtml(
                  l.photoId
                )}</a>`
              : '-'
          }</td>
          <td style="color:var(--text-secondary);">${NyxApp.escapeHtml(NyxApp.formatDateTime(l.createdAt))}</td>
        </tr>
      `
      )
      .join('');
  }

  // Login submit (Cookie HttpOnly seguro)
  els.loginForm.addEventListener('submit', async (e) => {
    e.preventDefault();
    els.loginError.style.display = 'none';
    const pin = els.loginPin.value;
    const res = await fetch('/api/admin/auth', {
      method: 'POST',
      credentials: 'same-origin',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ pin })
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      els.loginError.textContent = data.error || 'PIN incorreto. Tente novamente.';
      els.loginError.style.display = 'block';
      return;
    }
    els.loginPin.value = '';
    loadDashboard();
  });

  els.btnLogout.addEventListener('click', async () => {
    await fetch('/api/admin/logout', { method: 'POST', credentials: 'same-origin' });
    isAuthenticated = false;
    els.appSection.style.display = 'none';
    els.loginSection.style.display = 'block';
    els.loginPin.value = '';
  });

  // Salvar Configurações do Evento
  els.formEvent.addEventListener('submit', async (e) => {
    e.preventDefault();
    const payload = {
      eventName: els.cfgEventName.value.trim(),
      eventSubtitle: els.cfgEventSubtitle.value.trim(),
      eventDate: els.cfgEventDate.value,
      autoAdvanceSeconds: Number(els.cfgAutoAdvance.value || 0),
      hotFolderPath: els.cfgHotFolderPath.value.trim(),
      requireLead: els.cfgRequireLead.value === 'true'
    };
    const newPin = els.cfgAdminPin.value.trim();
    if (newPin) {
      payload.newAdminPin = newPin;
    }

    const res = await fetch('/api/admin/settings', {
      method: 'PUT',
      credentials: 'same-origin',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload)
    });
    const data = await res.json().catch(() => ({}));
    if (res.ok) {
      NyxApp.showToast(newPin ? 'Configurações e novo PIN salvos com criptografia!' : 'Configurações do evento salvas!');
      loadDashboard();
    } else {
      NyxApp.showToast(data.error || 'Erro ao salvar configurações.');
    }
  });

  // Escanear Hot Folder manualmente
  els.btnScanHf.addEventListener('click', async () => {
    const res = await fetch('/api/admin/hotfolder/scan', {
      method: 'POST',
      credentials: 'same-origin'
    });
    if (res.ok) {
      NyxApp.showToast('Varredura da Hot Folder executada!');
      loadDashboard();
    }
  });

  // Salvar Modo Online/Offline
  els.btnSaveNetwork.addEventListener('click', async () => {
    const payload = {
      mode: selectedMode,
      selectedLocalIp: els.cfgLocalIp.value,
      publicUrl: els.cfgPublicUrl.value.trim()
    };
    if (payload.mode === 'online' && !payload.publicUrl) {
      NyxApp.showToast('Informe a URL pública para ativar o Modo Online.');
      return;
    }
    const res = await fetch('/api/admin/settings', {
      method: 'PUT',
      credentials: 'same-origin',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload)
    });
    const data = await res.json().catch(() => ({}));
    if (res.ok) {
      NyxApp.showToast(`Modo ${payload.mode === 'online' ? 'Online' : 'Offline'} aplicado aos QR Codes!`);
      loadDashboard();
    } else {
      NyxApp.showToast(data.error || 'Erro ao salvar modo de rede.');
    }
  });

  // Upload manual via Admin
  els.uploadInput.addEventListener('change', async (e) => {
    const files = Array.from(e.target.files || []);
    if (!files.length) return;
    let uploaded = 0;
    let lastError = '';
    for (const file of files) {
      const dataUrl = await new Promise((resolve) => {
        const r = new FileReader();
        r.onload = () => resolve(r.result);
        r.readAsDataURL(file);
      });
      const res = await fetch('/api/photos', {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ imageData: dataUrl, originalName: file.name, source: 'admin' })
      });
      if (res.ok) {
        uploaded++;
      } else {
        const errData = await res.json().catch(() => ({}));
        lastError = errData.error || `Erro HTTP ${res.status}`;
      }
    }
    e.target.value = '';
    if (uploaded > 0) {
      NyxApp.showToast(`${uploaded} foto(s) enviada(s) para o evento!`);
    } else {
      NyxApp.showToast(lastError || 'Falha ao enviar foto.', 4500);
    }
    loadDashboard();
  });

  // Limpar todas as fotos
  els.btnClearPhotos.addEventListener('click', async () => {
    if (!confirm('Atenção: isso removerá TODAS as fotos do evento atual. Continuar?')) return;
    const res = await fetch('/api/admin/photos', {
      method: 'DELETE',
      credentials: 'same-origin'
    });
    if (res.ok) {
      NyxApp.showToast('Todas as fotos foram removidas.');
      loadDashboard();
    }
  });

  // Exportar CSV (autenticado por cookie HttpOnly, sem expor senha na URL)
  function exportCsv() {
    window.location.href = '/api/admin/leads.csv';
  }
  els.btnExportTop.addEventListener('click', exportCsv);
  els.btnExport.addEventListener('click', exportCsv);

  els.leadsSearch.addEventListener('input', () => {
    if (dashboard) renderLeads(dashboard.leads);
  });

  // Atualizações em tempo real
  NyxApp.connectEvents({
    onPhotoNew() {
      if (isAuthenticated) loadDashboard();
    },
    onPhotoDeleted() {
      if (isAuthenticated) loadDashboard();
    },
    onLeadNew() {
      if (isAuthenticated) loadDashboard();
    }
  });

  // Verifica se já existe sessão HttpOnly ativa
  loadDashboard();
})();
