(function () {
  'use strict';

  NyxApp.renderHeader('/capture');

  const els = {
    video: document.getElementById('cap-video'),
    preview: document.getElementById('cap-preview'),
    placeholder: document.getElementById('cap-placeholder'),
    countdown: document.getElementById('cap-countdown'),
    flash: document.getElementById('cap-flash'),
    canvas: document.getElementById('cap-canvas'),
    fileInput: document.getElementById('input-native-camera'),
    controlsLive: document.getElementById('controls-live'),
    controlsPreview: document.getElementById('controls-preview'),
    btnStart: document.getElementById('btn-start-camera'),
    btnFlip: document.getElementById('btn-flip-camera'),
    btnTimer: document.getElementById('btn-timer-toggle'),
    btnShutter: document.getElementById('btn-shutter'),
    btnRetake: document.getElementById('btn-retake'),
    btnUpload: document.getElementById('btn-upload'),
    btnNewPhoto: document.getElementById('btn-new-photo'),
    statusPill: document.getElementById('cap-status-pill'),
    resultCard: document.getElementById('cap-result'),
    resultQr: document.getElementById('cap-result-qr'),
    resultUrl: document.getElementById('cap-result-url'),
    resultLink: document.getElementById('cap-result-link')
  };

  let stream = null;
  let facingMode = 'environment';
  let timerSeconds = 3;
  let capturedDataUrl = null;
  let capturedFileName = 'captura.jpg';

  function stopStream() {
    if (stream) {
      stream.getTracks().forEach((t) => t.stop());
      stream = null;
    }
  }

  async function startCamera() {
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      NyxApp.showToast('Câmera ao vivo indisponível neste navegador/HTTP. Use "Câmera Nativa".', 4200);
      return;
    }
    stopStream();
    try {
      stream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode, width: { ideal: 1920 }, height: { ideal: 1440 } },
        audio: false
      });
      els.video.srcObject = stream;
      els.video.style.display = 'block';
      els.preview.style.display = 'none';
      els.placeholder.style.display = 'none';
      els.controlsLive.style.display = 'flex';
      els.controlsPreview.style.display = 'none';
      els.statusPill.className = 'pill pill-live';
      els.statusPill.innerHTML = '<span class="dot dot-pulse"></span> Câmera Ativa';
    } catch (err) {
      NyxApp.showToast('Não foi possível abrir a câmera ao vivo. Use "Câmera Nativa / Galeria".', 4200);
    }
  }

  function triggerFlash() {
    els.flash.style.opacity = '0.9';
    setTimeout(() => {
      els.flash.style.opacity = '0';
    }, 180);
  }

  function snapFromVideo() {
    const w = els.video.videoWidth || 1280;
    const h = els.video.videoHeight || 960;
    els.canvas.width = w;
    els.canvas.height = h;
    const ctx = els.canvas.getContext('2d');
    ctx.drawImage(els.video, 0, 0, w, h);
    capturedDataUrl = els.canvas.toDataURL('image/jpeg', 0.92);
    capturedFileName = `nyxcipher_${Date.now()}.jpg`;
    triggerFlash();
    showPreview();
  }

  function showPreview() {
    els.preview.src = capturedDataUrl;
    els.preview.style.display = 'block';
    els.video.style.display = 'none';
    els.placeholder.style.display = 'none';
    els.controlsLive.style.display = 'none';
    els.controlsPreview.style.display = 'flex';
  }

  async function handleShutter() {
    if (timerSeconds > 0) {
      els.btnShutter.disabled = true;
      els.countdown.style.display = 'flex';
      for (let i = timerSeconds; i >= 1; i--) {
        els.countdown.textContent = String(i);
        await new Promise((r) => setTimeout(r, 850));
      }
      els.countdown.style.display = 'none';
      els.btnShutter.disabled = false;
    }
    snapFromVideo();
  }

  // Redimensiona/converte imagem da câmera nativa para JPEG rápido e nítido
  function readFileAsDataUrl(file) {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(reader.result);
      reader.onerror = reject;
      reader.readAsDataURL(file);
    });
  }

  els.fileInput.addEventListener('change', async (e) => {
    const file = e.target.files && e.target.files[0];
    if (!file) return;
    try {
      capturedDataUrl = await readFileAsDataUrl(file);
      capturedFileName = file.name || `mobile_${Date.now()}.jpg`;
      showPreview();
    } catch (_) {
      NyxApp.showToast('Erro ao ler a imagem selecionada.');
    }
    e.target.value = '';
  });

  els.btnStart.addEventListener('click', startCamera);

  els.btnFlip.addEventListener('click', () => {
    facingMode = facingMode === 'environment' ? 'user' : 'environment';
    startCamera();
  });

  els.btnTimer.addEventListener('click', () => {
    const options = [0, 3, 5];
    const nextIdx = (options.indexOf(timerSeconds) + 1) % options.length;
    timerSeconds = options[nextIdx];
    els.btnTimer.textContent = timerSeconds === 0 ? 'Timer: Off' : `Timer: ${timerSeconds}s`;
  });

  els.btnShutter.addEventListener('click', handleShutter);

  els.btnRetake.addEventListener('click', () => {
    capturedDataUrl = null;
    if (stream) {
      els.preview.style.display = 'none';
      els.video.style.display = 'block';
      els.controlsPreview.style.display = 'none';
      els.controlsLive.style.display = 'flex';
    } else {
      els.preview.style.display = 'none';
      els.placeholder.style.display = 'block';
      els.controlsPreview.style.display = 'none';
    }
  });

  els.btnUpload.addEventListener('click', async () => {
    if (!capturedDataUrl) return;
    els.btnUpload.disabled = true;
    els.btnUpload.textContent = 'Enviando...';
    try {
      const res = await fetch('/api/photos', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          imageData: capturedDataUrl,
          originalName: capturedFileName,
          source: 'capture'
        })
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Falha no envio');

      els.resultCard.style.display = 'block';
      els.resultUrl.textContent = data.photo.shareUrl;
      els.resultLink.href = data.photo.pagePath;
      els.resultQr.innerHTML = NyxQR.toSVG(data.photo.shareUrl, { quiet: 3 });
      NyxApp.showToast('Foto enviada para o Telão Ao Vivo!');

      // Volta para estado pronto para a próxima foto
      els.btnRetake.click();
    } catch (err) {
      NyxApp.showToast(err.message || 'Erro ao enviar foto.');
    } finally {
      els.btnUpload.disabled = false;
      els.btnUpload.textContent = 'Enviar para o Telão Ao Vivo';
    }
  });

  els.btnNewPhoto.addEventListener('click', () => {
    els.resultCard.style.display = 'none';
    window.scrollTo({ top: 0, behavior: 'smooth' });
  });

  window.addEventListener('beforeunload', stopStream);
})();
