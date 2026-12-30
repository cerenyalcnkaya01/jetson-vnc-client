import RFB from './node_modules/@novnc/novnc/core/rfb.js';

const ipcRenderer = window.ipcRenderer;
const fs = require('fs');
const nodePath = require('path');

const form = document.getElementById('connect-form');
const ipInput = document.getElementById('ip-address');
const passwordInput = document.getElementById('password');
const sshUserInput = document.getElementById('ssh-user');
const sshPassInput = document.getElementById('ssh-password');
const errorMsg = document.getElementById('error-msg');
const connectBtn = document.getElementById('connect-btn');
const overlay = document.getElementById('connection-overlay');
const vncContainer = document.getElementById('vnc-container');
const disconnectBtn = document.getElementById('disconnect-btn');
const fullscreenBtn = document.getElementById('fullscreen-btn');
const clipboardBtn = document.getElementById('clipboard-btn');
const shutdownBtn = document.getElementById('shutdown-btn');
const rebootBtn = document.getElementById('reboot-btn');
const wifiBtn = document.getElementById('wifi-btn');
const wifiStatusDot = document.getElementById('wifi-status-dot');
const wifiModal = document.getElementById('wifi-modal');
const wifiModalClose = document.getElementById('wifi-modal-close');
const wifiScanBtn = document.getElementById('wifi-scan-btn');
const wifiNetworkList = document.getElementById('wifi-network-list');
const wifiSsidInput = document.getElementById('wifi-ssid');
const wifiPassInput = document.getElementById('wifi-pass');
const wifiConnectBtn = document.getElementById('wifi-connect-btn');
const wifiConnStatus = document.getElementById('wifi-conn-status');
const internetConnStatus = document.getElementById('internet-conn-status');
const wifiResultMsg = document.getElementById('wifi-result-msg');
const dropZone = document.getElementById('drop-zone');
const transferToast = document.getElementById('transfer-toast');
const transferToastClose = document.getElementById('transfer-toast-close');
const transferProgressFill = document.getElementById('transfer-progress-fill');
const transferStatusText = document.getElementById('transfer-status-text');

let rfb = null;
let connectedHost = '';
let connectedUser = '';
let connectedPass = '';
let dragCounter = 0; // Track nested drag events

// ── Load saved credentials ──────────────────────────────────────────────────
// Module scripts run after DOM is parsed, so elements already exist here
try {
    const saved = {
        ip: localStorage.getItem('jetsonIp'),
        user: localStorage.getItem('jetsonSshUser'),
        pass: localStorage.getItem('jetsonSshPass'),
        vnc: localStorage.getItem('jetsonVncPass')
    };
    if (saved.ip) ipInput.value = saved.ip;
    if (saved.user) sshUserInput.value = saved.user;
    if (saved.pass) sshPassInput.value = saved.pass;
    if (saved.vnc) passwordInput.value = saved.vnc;
    console.log('[Cache] Loaded:', saved.ip ? 'yes' : 'no');
} catch (e) {
    console.warn('[Cache] Load failed:', e);
}

function showError(msg) {
    errorMsg.style.display = 'block';
    errorMsg.textContent = msg;
    connectBtn.disabled = false;
    connectBtn.textContent = 'Connect';
}

function hideError() {
    errorMsg.style.display = 'none';
}

// ── Connect ─────────────────────────────────────────────────────────────────
form.addEventListener('submit', async (e) => {
    e.preventDefault();
    hideError();

    let host = ipInput.value.trim();
    let port = 5900;

    if (host.includes(':')) {
        const parts = host.split(':');
        host = parts[0];
        port = parseInt(parts[1], 10);
    }

    const password = passwordInput.value;
    const sshUser = sshUserInput.value.trim();
    const sshPassword = sshPassInput.value;

    // Save to localStorage immediately
    try {
        localStorage.setItem('jetsonIp', host);
        localStorage.setItem('jetsonSshUser', sshUser);
        localStorage.setItem('jetsonSshPass', sshPassword);
        localStorage.setItem('jetsonVncPass', password);
        console.log('[Cache] Saved credentials for', host);
    } catch (e) {
        console.warn('[Cache] Save failed:', e);
    }

    // Store for power controls
    connectedHost = host;
    connectedUser = sshUser;
    connectedPass = sshPassword;

    connectBtn.disabled = true;
    connectBtn.textContent = 'SSH ile baglaniliyor...';

    try {
        if (sshPassword) {
            await ipcRenderer.invoke('start-jetson-vnc-via-ssh', {
                host,
                username: sshUser,
                password: sshPassword,
                vncPassword: password
            });
        }

        connectBtn.textContent = 'VNC baglantisi kuruluyor...';

        const res = await ipcRenderer.invoke('start-proxy', { host, port });
        if (res.success) {
            connectVNC(res.wsPort, password);
        }
    } catch (err) {
        showError('Hata: ' + err);
    }
});

// ── VNC Connection ──────────────────────────────────────────────────────────
function connectVNC(wsPort, password) {
    const url = `ws://localhost:${wsPort}`;

    rfb = new RFB(vncContainer, url, {
        credentials: { password: password }
    });

    rfb.addEventListener('connect', () => {
        console.log('Connected to VNC server!');
        overlay.classList.add('hidden');
        document.title = 'Jetson Orin NX - Connected';

        // Set maximum quality for best image
        rfb.qualityLevel = 9;         // 0-9, 9 = best quality
        rfb.compressionLevel = 0;     // 0-9, 0 = no compression

        // Check internet status after VNC connects
        checkInternetStatus();

        // Sync clipboard on connect
        syncClipboardToRemote();
    });

    rfb.addEventListener('disconnect', (e) => {
        console.log('Disconnected', e.detail);
        overlay.classList.remove('hidden');
        rfb = null;

        let reason = e.detail.clean ? 'Baglanti duzgun kesildi' : 'Baglanti koptu';
        showError(reason);
        connectBtn.disabled = false;
        connectBtn.textContent = 'Connect';
        document.title = 'Jetson Orin NX - VNC Client';

        // Reset WiFi status dot
        wifiStatusDot.className = 'status-dot offline';

        ipcRenderer.invoke('stop-proxy');
    });

    rfb.addEventListener('credentialsrequired', () => {
        showError('VNC sifresi yanlis veya eksik');
        rfb.disconnect();
    });

    rfb.addEventListener('desktopname', (e) => {
        document.title = `Jetson VNC - ${e.detail.name}`;
    });

    // Clipboard: remote → local (when Jetson clipboard changes, copy to Windows)
    rfb.addEventListener('clipboard', (e) => {
        if (e.detail.text && e.detail.text !== lastLocalClipboardText) {
            lastLocalClipboardText = e.detail.text;
            ipcRenderer.invoke('clipboard-write-text', e.detail.text).then(() => {
                console.log('[Clipboard] Remote → Local OK');
                showPasteNotification('📋 Jetson\'dan kopyalandi');
            }).catch(() => { });
        }
    });

    rfb.scaleViewport = true;
    rfb.resizeSession = false; // Disabled: x11vnc doesn't handle dynamic resize well, causes cropping
}

// ── Clipboard: Reliable paste from Windows → Jetson ─────────────────────────

let lastLocalClipboardText = '';

// Listen for clipboard changes from Windows (polled every 500ms in main.js)
// This ensures Jetson's clipboard is ALWAYS perfectly in sync with Windows.
// No need to intercept Ctrl+V; normal pasting will just work.
ipcRenderer.on('clipboard-changed', (event, text) => {
    if (text !== lastLocalClipboardText) {
        lastLocalClipboardText = text;
        if (rfb) {
            rfb.clipboardPasteFrom(text);
            console.log('[Clipboard] Auto-synced from Windows, length:', text.length);
        }
    }
});

// Helper: show paste notification
function showPasteNotification(msg) {
    const notif = document.createElement('div');
    notif.className = 'paste-notification';
    notif.textContent = msg;
    document.body.appendChild(notif);
    setTimeout(() => notif.remove(), 2000);
}

// Universal Linux Paste Mechanism
// Maps Windows paste to Linux universal paste (Shift+Insert)
async function triggerLinuxPaste() {
    if (!rfb) return;
    try {
        const text = await ipcRenderer.invoke('clipboard-read-text');
        if (text) {
            rfb.clipboardPasteFrom(text);
            lastLocalClipboardText = text;
            
            // Wait slightly for x11vnc to process the clipboard change
            setTimeout(() => {
                if (rfb) {
                    rfb.sendKey(0xffe1, 'ShiftLeft', true);   // Shift Down
                    rfb.sendKey(0xff63, 'Insert', true);      // Insert Down
                    rfb.sendKey(0xff63, 'Insert', false);     // Insert Up
                    rfb.sendKey(0xffe1, 'ShiftLeft', false);  // Shift Up
                    showPasteNotification('📋 Yapistirildi');
                }
            }, 100);
        }
    } catch (e) {
        console.warn('[Clipboard] Paste failed:', e);
    }
}

// Toolbar paste button
clipboardBtn.addEventListener('click', () => {
    triggerLinuxPaste();
});

// Intercept Windows Ctrl+V and map it to Linux Shift+Insert
// This solves the issue where Ctrl+V doesn't work in Linux terminals
document.addEventListener('keydown', (e) => {
    if (rfb && e.ctrlKey && e.key.toLowerCase() === 'v') {
        e.preventDefault();
        e.stopPropagation();
        triggerLinuxPaste();
    }
}, true); // capture phase

// Auto-sync clipboard when window gets focus
window.addEventListener('focus', async () => {
    if (!rfb) return;
    try {
        const text = await ipcRenderer.invoke('clipboard-read-text');
        if (text && text !== lastLocalClipboardText) {
            lastLocalClipboardText = text;
            rfb.clipboardPasteFrom(text);
            console.log('[Clipboard] Synced on focus');
        }
    } catch(e) {}
});

// ── Disconnect ──────────────────────────────────────────────────────────────
disconnectBtn.addEventListener('click', () => {
    if (rfb) rfb.disconnect();
});

// ── Fullscreen ──────────────────────────────────────────────────────────────
fullscreenBtn.addEventListener('click', () => {
    if (!document.fullscreenElement) {
        document.body.requestFullscreen().catch(() => { });
        fullscreenBtn.innerHTML = '&#x26F6; Kucult';
    } else {
        document.exitFullscreen();
        fullscreenBtn.innerHTML = '&#x26F6; Tam Ekran';
    }
});

// ── Power Controls ──────────────────────────────────────────────────────────
shutdownBtn.addEventListener('click', async () => {
    if (!connectedHost) return;
    if (!confirm('Jetson cihazini KAPATMAK istediginize emin misiniz?')) return;

    try {
        await ipcRenderer.invoke('jetson-shutdown', {
            host: connectedHost,
            username: connectedUser,
            password: connectedPass
        });
        if (rfb) rfb.disconnect();
        alert('Jetson kapatma komutu gonderildi. Cihaz kapanacak.');
    } catch (e) {
        alert('Kapatma hatasi: ' + e);
    }
});

rebootBtn.addEventListener('click', async () => {
    if (!connectedHost) return;
    if (!confirm('Jetson cihazini YENIDEN BASLATMAK istediginize emin misiniz?')) return;

    try {
        await ipcRenderer.invoke('jetson-reboot', {
            host: connectedHost,
            username: connectedUser,
            password: connectedPass
        });
        if (rfb) rfb.disconnect();
        alert('Jetson yeniden baslatiliyor. 1-2 dakika sonra tekrar Connect yapabilirsiniz.');
    } catch (e) {
        alert('Yeniden baslatma hatasi: ' + e);
    }
});

// ══════════════════════════════════════════════════════════════════════════════
// ── WiFi / Internet Management ──────────────────────────────────────────────
// ══════════════════════════════════════════════════════════════════════════════

// Check internet status (called after VNC connects)
async function checkInternetStatus() {
    if (!connectedHost || !connectedUser || !connectedPass) return;

    try {
        const result = await ipcRenderer.invoke('check-jetson-internet', {
            host: connectedHost,
            username: connectedUser,
            password: connectedPass
        });

        if (result.success) {
            // Update toolbar dot
            wifiStatusDot.className = result.hasInternet ? 'status-dot online' : 'status-dot offline';
            console.log('[WiFi] Internet:', result.hasInternet, 'WiFi:', result.wifiConnected, result.wifiName);
        }
    } catch (e) {
        console.warn('[WiFi] Status check failed:', e);
        wifiStatusDot.className = 'status-dot offline';
    }
}

// Open WiFi modal
wifiBtn.addEventListener('click', () => {
    if (!connectedHost) {
        alert('Once Jetson\'a baglanin.');
        return;
    }
    wifiModal.classList.remove('hidden');
    scanWifiNetworks();
});

// Close WiFi modal
wifiModalClose.addEventListener('click', () => {
    wifiModal.classList.add('hidden');
});

// Close on overlay click
wifiModal.addEventListener('click', (e) => {
    if (e.target === wifiModal) {
        wifiModal.classList.add('hidden');
    }
});

// Scan WiFi networks
wifiScanBtn.addEventListener('click', () => {
    scanWifiNetworks();
});

async function scanWifiNetworks() {
    wifiScanBtn.disabled = true;
    wifiScanBtn.textContent = '⏳ Taraniyor...';
    wifiNetworkList.innerHTML = '<div class="wifi-loading">Aglar taraniyor...</div>';
    hideWifiResult();

    try {
        const result = await ipcRenderer.invoke('scan-jetson-wifi', {
            host: connectedHost,
            username: connectedUser,
            password: connectedPass
        });

        if (result.success) {
            // Update status bar
            updateWifiStatusBar(result);

            // Render network list
            if (result.networks.length === 0) {
                wifiNetworkList.innerHTML = '<div class="wifi-empty">Hic WiFi agi bulunamadi.</div>';
            } else {
                wifiNetworkList.innerHTML = '';
                for (const net of result.networks) {
                    const item = document.createElement('div');
                    item.className = 'wifi-network-item' + (net.active ? ' active' : '');

                    // Signal strength (0-100 → 1-4 bars)
                    const bars = net.signal >= 75 ? 4 : net.signal >= 50 ? 3 : net.signal >= 25 ? 2 : 1;

                    item.innerHTML = `
                        <span class="wifi-network-ssid">${escapeHtml(net.ssid)}</span>
                        ${net.active ? '<span class="wifi-network-active-badge">Bagli</span>' : ''}
                        <span class="wifi-network-security">${escapeHtml(net.security || 'Acik')}</span>
                        <div class="wifi-signal-bars">
                            <div class="wifi-signal-bar bar-1 ${bars >= 1 ? 'active' : ''}"></div>
                            <div class="wifi-signal-bar bar-2 ${bars >= 2 ? 'active' : ''}"></div>
                            <div class="wifi-signal-bar bar-3 ${bars >= 3 ? 'active' : ''}"></div>
                            <div class="wifi-signal-bar bar-4 ${bars >= 4 ? 'active' : ''}"></div>
                        </div>
                    `;

                    // Click to select
                    item.addEventListener('click', () => {
                        wifiSsidInput.value = net.ssid;
                        wifiPassInput.value = '';
                        wifiPassInput.focus();
                    });

                    wifiNetworkList.appendChild(item);
                }
            }
        } else {
            wifiNetworkList.innerHTML = '<div class="wifi-empty">Tarama basarisiz: ' + (result.error || 'Bilinmeyen hata') + '</div>';
        }
    } catch (e) {
        wifiNetworkList.innerHTML = '<div class="wifi-empty">Hata: ' + e + '</div>';
    }

    wifiScanBtn.disabled = false;
    wifiScanBtn.textContent = '🔄 Tara';
}

function updateWifiStatusBar(result) {
    if (result.wifiConnected) {
        wifiConnStatus.textContent = result.wifiName || 'Bagli';
        wifiConnStatus.className = 'wifi-status-value connected';
    } else {
        wifiConnStatus.textContent = 'Bagli degil';
        wifiConnStatus.className = 'wifi-status-value disconnected';
    }

    if (result.hasInternet) {
        internetConnStatus.textContent = 'Erisim var ✓';
        internetConnStatus.className = 'wifi-status-value connected';
        wifiStatusDot.className = 'status-dot online';
    } else {
        internetConnStatus.textContent = 'Erisim yok ✗';
        internetConnStatus.className = 'wifi-status-value disconnected';
        wifiStatusDot.className = 'status-dot offline';
    }
}

// Connect to WiFi
wifiConnectBtn.addEventListener('click', async () => {
    const ssid = wifiSsidInput.value.trim();
    if (!ssid) {
        showWifiResult('Lutfen bir SSID girin.', false);
        return;
    }

    wifiConnectBtn.disabled = true;
    wifiConnectBtn.textContent = 'Baglaniyor...';
    hideWifiResult();

    try {
        const result = await ipcRenderer.invoke('setup-jetson-wifi', {
            host: connectedHost,
            username: connectedUser,
            password: connectedPass,
            ssid: ssid,
            wifiPassword: wifiPassInput.value
        });

        if (result.success) {
            showWifiResult(result.message, true);
            wifiStatusDot.className = 'status-dot online';
            // Refresh network list
            await scanWifiNetworks();
        } else {
            showWifiResult(result.message || result.error || 'Baglanti basarisiz', false);
        }
    } catch (e) {
        showWifiResult('Hata: ' + e, false);
    }

    wifiConnectBtn.disabled = false;
    wifiConnectBtn.textContent = 'Baglan ve Otomatik Ayarla';
});

function showWifiResult(msg, success) {
    wifiResultMsg.textContent = msg;
    wifiResultMsg.className = 'wifi-result-msg ' + (success ? 'success' : 'error');
}

function hideWifiResult() {
    wifiResultMsg.className = 'wifi-result-msg hidden';
}

function escapeHtml(text) {
    const div = document.createElement('div');
    div.textContent = text;
    return div.innerHTML;
}

// ══════════════════════════════════════════════════════════════════════════════
// ── File Drag & Drop (Windows → Jetson via SFTP) ────────────────────────────
// ══════════════════════════════════════════════════════════════════════════════

// Prevent default drag behavior globally
document.addEventListener('dragover', (e) => {
    e.preventDefault();
    e.stopPropagation();
});

document.addEventListener('dragenter', (e) => {
    e.preventDefault();
    e.stopPropagation();
    dragCounter++;

    // Only show drop zone when VNC is connected and files are being dragged
    if (rfb && e.dataTransfer && e.dataTransfer.types.includes('Files')) {
        dropZone.classList.remove('hidden');
    }
});

document.addEventListener('dragleave', (e) => {
    e.preventDefault();
    e.stopPropagation();
    dragCounter--;

    if (dragCounter <= 0) {
        dragCounter = 0;
        dropZone.classList.add('hidden');
    }
});

document.addEventListener('drop', async (e) => {
    e.preventDefault();
    e.stopPropagation();
    dragCounter = 0;
    dropZone.classList.add('hidden');

    if (!rfb || !connectedHost) {
        alert('Once Jetson\'a baglanin.');
        return;
    }

    const droppedFiles = e.dataTransfer.files;
    if (!droppedFiles || droppedFiles.length === 0) return;

    console.log(`[DnD] ${droppedFiles.length} file(s) dropped`);

    // Show transfer toast
    transferToast.classList.remove('hidden');
    transferToast.className = 'transfer-toast';
    transferProgressFill.style.width = '0%';
    transferStatusText.textContent = `${droppedFiles.length} dosya okunuyor...`;

    try {
        // Read files using Node.js fs (Electron has access)
        const fileDataArray = [];
        for (let i = 0; i < droppedFiles.length; i++) {
            const file = droppedFiles[i];
            const filePath = file.path; // Electron provides the full path

            if (!filePath) {
                console.warn('[DnD] No path for file:', file.name);
                continue;
            }

            try {
                const data = fs.readFileSync(filePath);
                fileDataArray.push({
                    name: file.name,
                    data: data.toString('base64'),
                    size: data.length
                });
                console.log(`[DnD] Read: ${file.name} (${(data.length / 1024).toFixed(1)} KB)`);
            } catch (readErr) {
                console.error(`[DnD] Failed to read ${file.name}:`, readErr.message);
            }
        }

        if (fileDataArray.length === 0) {
            transferStatusText.textContent = 'Dosyalar okunamadi!';
            transferToast.className = 'transfer-toast error';
            setTimeout(() => transferToast.classList.add('hidden'), 3000);
            return;
        }

        // Calculate total size for display
        const totalSize = fileDataArray.reduce((sum, f) => sum + f.size, 0);
        const totalSizeStr = totalSize > 1024 * 1024
            ? (totalSize / (1024 * 1024)).toFixed(1) + ' MB'
            : (totalSize / 1024).toFixed(1) + ' KB';

        transferStatusText.textContent = `${fileDataArray.length} dosya gonderiliyor (${totalSizeStr})...`;
        transferProgressFill.style.width = '10%';

        // Upload via SFTP
        const targetDir = `/home/${connectedUser}/Desktop`;
        const result = await ipcRenderer.invoke('upload-files-to-jetson', {
            host: connectedHost,
            username: connectedUser,
            password: connectedPass,
            files: fileDataArray,
            targetDir: targetDir
        });

        if (result.success) {
            const successCount = result.results.filter(r => r.success).length;
            const failCount = result.results.filter(r => !r.success).length;

            transferProgressFill.style.width = '100%';

            if (failCount === 0) {
                transferStatusText.textContent = `✓ ${successCount} dosya basariyla gonderildi!`;
                transferToast.className = 'transfer-toast success';
            } else {
                transferStatusText.textContent = `${successCount} basarili, ${failCount} basarisiz`;
                transferToast.className = 'transfer-toast error';
            }
        } else {
            transferStatusText.textContent = 'Transfer basarisiz: ' + (result.error || '');
            transferToast.className = 'transfer-toast error';
        }
    } catch (err) {
        console.error('[DnD] Upload error:', err);
        transferStatusText.textContent = 'Hata: ' + err;
        transferToast.className = 'transfer-toast error';
        transferProgressFill.style.width = '0%';
    }

    // Auto-hide toast after 5 seconds
    setTimeout(() => {
        transferToast.classList.add('hidden');
    }, 5000);
});

// Listen for upload progress from main process
ipcRenderer.on('upload-progress', (event, data) => {
    const pct = Math.round((data.current / data.total) * 100);
    transferProgressFill.style.width = pct + '%';
    transferStatusText.textContent = `${data.fileName} (${data.current}/${data.total})`;
});

// Transfer toast close button
transferToastClose.addEventListener('click', () => {
    transferToast.classList.add('hidden');
});
