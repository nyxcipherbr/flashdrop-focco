const os = require('os');

const VIRTUAL_IFACE_RE = /^(docker|br-|veth|virbr|vmnet|vboxnet|tun|tap|tailscale|wg|zt|lo)/i;

/**
 * Detecta automaticamente os endereços IPv4 da rede local (Wi-Fi / Ethernet)
 * ignorando interfaces loopback e priorizando Wi-Fi / LAN real sobre Docker/VPN.
 */
function getLocalIPv4Addresses() {
  const interfaces = os.networkInterfaces();
  const results = [];

  for (const [name, addrs] of Object.entries(interfaces)) {
    if (!addrs) continue;
    for (const addr of addrs) {
      const family = typeof addr.family === 'string' ? addr.family : addr.family === 4 ? 'IPv4' : 'IPv6';
      if (family === 'IPv4' && !addr.internal) {
        const isVirtual = VIRTUAL_IFACE_RE.test(name);
        const isWifi = /^(wl|wlan|wlp|wi-?fi)/i.test(name);
        const isEth = /^(en|eth|eno|enp)/i.test(name);
        const isLanSubnet = /^192\.168\./.test(addr.address) || /^10\./.test(addr.address);

        let priority = 3;
        if (!isVirtual && isWifi && isLanSubnet) priority = 0;
        else if (!isVirtual && (isWifi || isEth) && isLanSubnet) priority = 1;
        else if (!isVirtual) priority = 2;
        else priority = 4;

        results.push({
          interface: name,
          address: addr.address,
          isVirtual,
          priority
        });
      }
    }
  }

  results.sort((a, b) => a.priority - b.priority || a.interface.localeCompare(b.interface));
  return results;
}

/**
 * Retorna o melhor IP local disponível ou 127.0.0.1 como fallback.
 */
function getPrimaryLocalIP(preferredIP = '') {
  const list = getLocalIPv4Addresses();
  if (preferredIP && list.some((i) => i.address === preferredIP)) {
    return preferredIP;
  }
  return list.length > 0 ? list[0].address : '127.0.0.1';
}

/**
 * Constrói a URL base ativa respeitando o modo Online (URL pública) ou Offline (Wi-Fi Local).
 */
function getActiveBaseUrl(settings, port) {
  if (settings.mode === 'online' && settings.publicUrl && settings.publicUrl.trim()) {
    return settings.publicUrl.trim().replace(/\/+$/, '');
  }
  const ip = getPrimaryLocalIP(settings.selectedLocalIp);
  return `http://${ip}:${port}`;
}

module.exports = {
  getLocalIPv4Addresses,
  getPrimaryLocalIP,
  getActiveBaseUrl
};
