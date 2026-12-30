const { app, BrowserWindow, ipcMain, screen, clipboard } = require('electron');
const path = require('path');
const fs = require('fs');
const WebSocket = require('ws');
const net = require('net');
const { Client } = require('ssh2');

let mainWindow;
let wss = null;
let sshConn = null;

function createWindow() {
  // Get primary display dimensions for full resolution
  const primaryDisplay = screen.getPrimaryDisplay();
  const { width, height } = primaryDisplay.workAreaSize;
  const scaleFactor = primaryDisplay.scaleFactor || 1;

  mainWindow = new BrowserWindow({
    width: width,
    height: height,
    minWidth: 800,
    minHeight: 600,
    webPreferences: {
      nodeIntegration: true,
      contextIsolation: false
    },
    autoHideMenuBar: true,
    title: 'Jetson Orin NX - VNC Client',
    backgroundColor: '#0d1117',
    icon: path.join(__dirname, 'icon.png')
  });
  mainWindow.maximize();
  mainWindow.loadFile('index.html');
}

// ── Screen Info ─────────────────────────────────────────────────────────────
ipcMain.handle('get-screen-info', async () => {
  const primaryDisplay = screen.getPrimaryDisplay();
  return {
    width: primaryDisplay.size.width,
    height: primaryDisplay.size.height,
    scaleFactor: primaryDisplay.scaleFactor || 1,
    workArea: primaryDisplay.workAreaSize
  };
});

// ── Native Clipboard Access ─────────────────────────────────────────────────
ipcMain.handle('clipboard-read-text', async () => {
  return clipboard.readText();
});

ipcMain.handle('clipboard-write-text', async (event, text) => {
  clipboard.writeText(text);
  return true;
});

app.whenReady().then(createWindow);
app.on('window-all-closed', () => {
  if (sshConn) { try { sshConn.end(); } catch (e) { } sshConn = null; }
  if (wss) { try { wss.close(); } catch (e) { } wss = null; }
  if (process.platform !== 'darwin') app.quit();
});

// ── TCP ↔ WebSocket Proxy ───────────────────────────────────────────────────
ipcMain.handle('start-proxy', async (event, { host, port }) => {
  if (wss) { try { wss.close(); } catch (e) { } wss = null; }

  return new Promise((resolve, reject) => {
    wss = new WebSocket.Server({ port: 0 });

    wss.on('connection', (ws) => {
      const tp = parseInt(port) || 5900;
      console.log(`[Proxy] WS → TCP ${host}:${tp}`);
      const tcp = net.connect({ host, port: tp });
      tcp.on('connect', () => console.log('[Proxy] TCP connected'));
      ws.on('message', (m) => tcp.write(m));
      tcp.on('data', (d) => { if (ws.readyState === WebSocket.OPEN) ws.send(d); });
      ws.on('close', () => tcp.end());
      tcp.on('close', () => { if (ws.readyState === WebSocket.OPEN) ws.close(); });
      tcp.on('error', (e) => { console.error('[Proxy] TCP:', e.message); ws.close(); });
      ws.on('error', (e) => { console.error('[Proxy] WS:', e.message); tcp.end(); });
    });

    wss.on('error', (e) => reject(e.message));
    wss.on('listening', () => {
      const p = wss.address().port;
      console.log(`[Proxy] ws://localhost:${p}`);
      resolve({ success: true, wsPort: p });
    });
  });
});

ipcMain.handle('stop-proxy', async () => {
  if (wss) { try { wss.close(); } catch (e) { } wss = null; }
  if (sshConn) { try { sshConn.end(); } catch (e) { } sshConn = null; }
  return true;
});

// ── Helper: run a single command over SSH, return stdout ────────────────────
function sshExec(conn, cmd) {
  return new Promise((resolve, reject) => {
    conn.exec(cmd, (err, stream) => {
      if (err) return reject(err);
      let out = '';
      stream.on('data', (d) => { out += d.toString(); });
      stream.stderr.on('data', (d) => { out += d.toString(); });
      stream.on('close', () => resolve(out));
    });
  });
}

// ── Helper: quick SSH command (for power controls) ──────────────────────────
function quickSSH(host, username, password, cmd) {
  return new Promise((resolve, reject) => {
    const conn = new Client();
    conn.on('ready', () => {
      conn.exec(cmd, { pty: true }, (err, stream) => {
        if (err) { conn.end(); return reject(err.message); }
        stream.write(password + '\n');
        let out = '';
        stream.on('data', (d) => { out += d.toString(); });
        stream.on('close', () => { conn.end(); resolve(out); });
      });
    });
    conn.on('error', (err) => reject(err.message));
    conn.on('keyboard-interactive', (n, i, l, p, cb) => cb([password]));
    conn.connect({
      host, port: 22, username, password, tryKeyboard: true,
      readyTimeout: 30000, keepaliveInterval: 10000,
      algorithms: {
        kex: ['ecdh-sha2-nistp256','ecdh-sha2-nistp384','ecdh-sha2-nistp521','diffie-hellman-group14-sha256','diffie-hellman-group14-sha1'],
        serverHostKey: ['ssh-rsa','ecdsa-sha2-nistp256','ecdsa-sha2-nistp521','ssh-ed25519'],
        cipher: ['aes128-gcm@openssh.com','aes256-gcm@openssh.com','aes128-ctr','aes192-ctr','aes256-ctr'],
        hmac: ['hmac-sha2-256','hmac-sha2-512','hmac-sha1']
      }
    });
  });
}

// ── SSH → start x11vnc ─────────────────────────────────────────────────────
ipcMain.handle('start-jetson-vnc-via-ssh', async (event, { host, username, password, vncPassword }) => {
  if (sshConn) { try { sshConn.end(); } catch (e) { } sshConn = null; }

  const conn = new Client();
  sshConn = conn;

  return new Promise((resolve, reject) => {
    let settled = false;
    const done = (fn, v) => { if (!settled) { settled = true; fn(v); } };

    conn.on('ready', async () => {
      console.log('[SSH] Connected to', host);

      try {
        // Step 1: Kill any existing x11vnc
        await sshExec(conn, `echo "${password}" | sudo -S pkill -9 x11vnc 2>/dev/null; sleep 1`);
        console.log('[Step1] Killed old x11vnc');

        // Step 2: Store VNC password if provided
        if (vncPassword) {
          await sshExec(conn, `echo "${password}" | sudo -S x11vnc -storepasswd "${vncPassword}" /etc/x11vnc.pass 2>/dev/null`);
          console.log('[Step2] VNC password stored');
        }

        // Step 3: Detect display environment for logging
        const envInfo = await sshExec(conn, `echo "DISPLAYS:"; ls /tmp/.X11-unix/ 2>/dev/null; echo "XORG:"; ps aux | grep '[X]org' | head -1; echo "XWAYLAND:"; ps aux | grep '[X]wayland' | head -1`);
        console.log('[Step3] Environment:', envInfo);

        // Step 4: Start x11vnc with -find and -auth guess
        // -find: automatically find the display (searches /tmp/.X11-unix, env, etc.)  
        // -auth guess: automatically guess the Xauthority file
        // -noxdamage: avoid DAMAGE extension issues on Jetson
        // -repeat: allow keyboard repeat
        // -noxrecord: avoid RECORD extension issues
        // -noloop: don't loop if display not found (exit with error instead)
        const vncAuth = vncPassword ? '-rfbauth /etc/x11vnc.pass' : '-nopw';
        const x11vncCmd = `echo "${password}" | sudo -S x11vnc -find -auth guess -noxdamage -noxrecord -repeat ${vncAuth} -rfbport 5900 -shared -forever 2>&1`;

        console.log('[Step4] Starting x11vnc with -find -auth guess');

        conn.exec(x11vncCmd, { pty: true }, (err, stream) => {
          if (err) return done(reject, 'SSH exec: ' + err.message);

          let output = '';

          stream.on('data', (data) => {
            const text = data.toString();
            output += text;
            
            // Log important lines only (skip deprecated warnings)
            const important = text.split('\n').filter(l => {
              const t = l.trim();
              return t && !t.startsWith('removed:') && !t.startsWith('renamed:') && !t.startsWith('20/');
            });
            if (important.length > 0) {
              console.log('[x11vnc]', important.join(' | ').substring(0, 300));
            }

            if (!settled && output.includes('PORT=')) {
              const m = output.match(/PORT=(\d+)/);
              if (m) {
                console.log('[OK] x11vnc READY on port', m[1]);
                done(resolve, { success: true, port: parseInt(m[1]) });
              }
            }
          });

          stream.stderr.on('data', (data) => {
            const text = data.toString();
            output += text;

            if (!settled && output.includes('PORT=')) {
              const m = output.match(/PORT=(\d+)/);
              if (m) {
                console.log('[OK] x11vnc READY on port', m[1]);
                done(resolve, { success: true, port: parseInt(m[1]) });
              }
            }
          });

          stream.on('close', () => {
            console.log('[x11vnc] Stream closed. Output tail:', output.slice(-500));
            if (!settled) {
              if (output.includes('XOpenDisplay failed') || output.includes('cannot open display')) {
                done(reject, 'X ekrani bulunamadi. Jetson masaustunun acik olmasi gerekiyor.\n\nCozumler:\n1. Jetson\'a HDMI/DP kablo takin\n2. Jetson ekraninda kullanici oturumu acin\n3. Headless kullaniyorsaniz: sudo apt install xserver-xorg-video-dummy');
              } else if (output.includes('address already in use')) {
                done(reject, 'Port 5900 baska bir uygulama tarafindan kulllaniliyor.');
              } else {
                done(reject, 'x11vnc beklenmedik sekilde kapandi:\n' + output.slice(-500));
              }
            }
          });

          // Timeout: 30 seconds
          setTimeout(() => {
            if (!settled) {
              if (output.includes('loop: sleeping') || output.includes('XOpenDisplay')) {
                done(reject, 'Display bulunamadi.\n\nJetson ekraninda masaustu oturumu acik olmali.\nHDMI/DP kablo takili degilse x11vnc calismaz.\n\nDetay:\n' + output.slice(-300));
              } else {
                done(reject, 'Zaman asimi (30s):\n' + output.slice(-500));
              }
              try { stream.close(); } catch (e) { }
            }
          }, 30000);
        });

      } catch (e) {
        done(reject, 'SSH hata: ' + (e.message || e));
      }
    });

    conn.on('error', (err) => done(reject, 'SSH baglanti: ' + err.message));
    conn.on('keyboard-interactive', (n, i, l, p, cb) => cb([password]));
    conn.connect({
      host, port: 22, username, password,
      tryKeyboard: true,
      readyTimeout: 30000,
      keepaliveInterval: 10000,
      keepaliveCountMax: 3,
      algorithms: {
        kex: ['ecdh-sha2-nistp256','ecdh-sha2-nistp384','ecdh-sha2-nistp521','diffie-hellman-group14-sha256','diffie-hellman-group14-sha1','diffie-hellman-group1-sha1'],
        serverHostKey: ['ssh-rsa','ecdsa-sha2-nistp256','ecdsa-sha2-nistp384','ecdsa-sha2-nistp521','ssh-ed25519'],
        cipher: ['aes128-gcm@openssh.com','aes256-gcm@openssh.com','aes128-ctr','aes192-ctr','aes256-ctr'],
        hmac: ['hmac-sha2-256','hmac-sha2-512','hmac-sha1']
      }
    });
  });
});

// ── Power Controls ──────────────────────────────────────────────────────────
ipcMain.handle('jetson-shutdown', async (event, { host, username, password }) => {
  console.log('[Power] Shutting down Jetson...');
  return quickSSH(host, username, password, 'sudo shutdown -h now');
});

ipcMain.handle('jetson-reboot', async (event, { host, username, password }) => {
  console.log('[Power] Rebooting Jetson...');
  return quickSSH(host, username, password, 'sudo reboot');
});

// ── WiFi / Internet Controls ────────────────────────────────────────────────

// Scan available WiFi networks on Jetson
ipcMain.handle('scan-jetson-wifi', async (event, { host, username, password }) => {
  console.log('[WiFi] Scanning networks...');
  try {
    const conn = new Client();
    return await new Promise((resolve, reject) => {
      conn.on('ready', async () => {
        try {
          // Rescan
          await sshExec(conn, `echo "${password}" | sudo -S nmcli dev wifi rescan 2>/dev/null; sleep 2`);
          // List networks
          const list = await sshExec(conn, 'nmcli -t -f SSID,SIGNAL,SECURITY,ACTIVE dev wifi list 2>/dev/null');
          // Current connection status
          const status = await sshExec(conn, 'nmcli -t -f TYPE,STATE,CONNECTION dev status 2>/dev/null');
          // Internet test
          const ping = await sshExec(conn, 'ping -c 1 -W 3 8.8.8.8 2>/dev/null && echo INTERNET_OK || echo INTERNET_FAIL');
          conn.end();

          const networks = list.trim().split('\n')
            .filter(line => line.trim())
            .map(line => {
              const parts = line.split(':');
              return {
                ssid: parts[0] || '',
                signal: parseInt(parts[1]) || 0,
                security: parts[2] || '',
                active: parts[3] === 'yes'
              };
            })
            .filter(n => n.ssid); // Filter empty SSIDs

          // Deduplicate by SSID, keep strongest signal
          const seen = {};
          const unique = [];
          for (const n of networks) {
            if (!seen[n.ssid] || n.signal > seen[n.ssid].signal) {
              seen[n.ssid] = n;
            }
          }
          for (const ssid of Object.keys(seen)) {
            unique.push(seen[ssid]);
          }
          unique.sort((a, b) => b.signal - a.signal);

          const hasInternet = ping.includes('INTERNET_OK');
          const wifiLine = status.split('\n').find(l => l.includes('wifi'));
          const wifiConnected = wifiLine ? wifiLine.includes('connected') && !wifiLine.includes('disconnected') : false;
          const wifiName = wifiLine ? wifiLine.split(':')[2] || '' : '';

          resolve({
            success: true,
            networks: unique,
            wifiConnected,
            wifiName: wifiName.trim(),
            hasInternet
          });
        } catch (e) {
          conn.end();
          reject('WiFi tarama hatasi: ' + (e.message || e));
        }
      });
      conn.on('error', (err) => reject('SSH: ' + err.message));
      conn.on('keyboard-interactive', (n, i, l, p, cb) => cb([password]));
      conn.connect({ host, port: 22, username, password, tryKeyboard: true, readyTimeout: 30000, keepaliveInterval: 10000,
        algorithms: { kex: ['ecdh-sha2-nistp256','ecdh-sha2-nistp384','ecdh-sha2-nistp521','diffie-hellman-group14-sha256','diffie-hellman-group14-sha1'], serverHostKey: ['ssh-rsa','ecdsa-sha2-nistp256','ecdsa-sha2-nistp521','ssh-ed25519'], cipher: ['aes128-gcm@openssh.com','aes256-gcm@openssh.com','aes128-ctr','aes192-ctr','aes256-ctr'], hmac: ['hmac-sha2-256','hmac-sha2-512','hmac-sha1'] } });
    });
  } catch (e) {
    return { success: false, error: String(e) };
  }
});

// Connect to a WiFi network and set autoconnect
ipcMain.handle('setup-jetson-wifi', async (event, { host, username, password, ssid, wifiPassword }) => {
  console.log('[WiFi] Connecting to:', ssid);
  try {
    const conn = new Client();
    return await new Promise((resolve, reject) => {
      conn.on('ready', async () => {
        try {
          // Try to connect
          let result;
          if (wifiPassword) {
            result = await sshExec(conn, `echo "${password}" | sudo -S nmcli dev wifi connect "${ssid}" password "${wifiPassword}" 2>&1`);
          } else {
            result = await sshExec(conn, `echo "${password}" | sudo -S nmcli dev wifi connect "${ssid}" 2>&1`);
          }
          console.log('[WiFi] Connect result:', result.trim());

          // Set autoconnect regardless
          await sshExec(conn, `echo "${password}" | sudo -S nmcli con modify "${ssid}" connection.autoconnect yes 2>&1`);
          // Set autoconnect priority high
          await sshExec(conn, `echo "${password}" | sudo -S nmcli con modify "${ssid}" connection.autoconnect-priority 100 2>&1`);

          // Wait a moment and test
          await sshExec(conn, 'sleep 3');
          const ping = await sshExec(conn, 'ping -c 1 -W 3 8.8.8.8 2>/dev/null && echo INTERNET_OK || echo INTERNET_FAIL');
          conn.end();

          const success = result.includes('successfully') || ping.includes('INTERNET_OK');
          resolve({
            success,
            message: success ? 'WiFi baglandi ve otomatik baglanti ayarlandi!' : 'Baglanti basarisiz: ' + result.trim(),
            hasInternet: ping.includes('INTERNET_OK')
          });
        } catch (e) {
          conn.end();
          reject('WiFi baglanti hatasi: ' + (e.message || e));
        }
      });
      conn.on('error', (err) => reject('SSH: ' + err.message));
      conn.on('keyboard-interactive', (n, i, l, p, cb) => cb([password]));
      conn.connect({ host, port: 22, username, password, tryKeyboard: true, readyTimeout: 30000, keepaliveInterval: 10000,
        algorithms: { kex: ['ecdh-sha2-nistp256','ecdh-sha2-nistp384','ecdh-sha2-nistp521','diffie-hellman-group14-sha256','diffie-hellman-group14-sha1'], serverHostKey: ['ssh-rsa','ecdsa-sha2-nistp256','ecdsa-sha2-nistp521','ssh-ed25519'], cipher: ['aes128-gcm@openssh.com','aes256-gcm@openssh.com','aes128-ctr','aes192-ctr','aes256-ctr'], hmac: ['hmac-sha2-256','hmac-sha2-512','hmac-sha1'] } });
    });
  } catch (e) {
    return { success: false, error: String(e) };
  }
});

// Check internet connectivity
ipcMain.handle('check-jetson-internet', async (event, { host, username, password }) => {
  console.log('[WiFi] Checking internet...');
  try {
    const conn = new Client();
    return await new Promise((resolve, reject) => {
      conn.on('ready', async () => {
        try {
          const ping = await sshExec(conn, 'ping -c 1 -W 3 8.8.8.8 2>/dev/null && echo INTERNET_OK || echo INTERNET_FAIL');
          const status = await sshExec(conn, 'nmcli -t -f TYPE,STATE,CONNECTION dev status 2>/dev/null');
          conn.end();

          const wifiLine = status.split('\n').find(l => l.includes('wifi'));
          const wifiConnected = wifiLine ? wifiLine.includes('connected') && !wifiLine.includes('disconnected') : false;
          const wifiName = wifiLine ? wifiLine.split(':')[2] || '' : '';

          resolve({
            success: true,
            hasInternet: ping.includes('INTERNET_OK'),
            wifiConnected,
            wifiName: wifiName.trim()
          });
        } catch (e) {
          conn.end();
          reject('Internet kontrol hatasi: ' + (e.message || e));
        }
      });
      conn.on('error', (err) => reject('SSH: ' + err.message));
      conn.on('keyboard-interactive', (n, i, l, p, cb) => cb([password]));
      conn.connect({ host, port: 22, username, password, tryKeyboard: true, readyTimeout: 30000, keepaliveInterval: 10000,
        algorithms: { kex: ['ecdh-sha2-nistp256','ecdh-sha2-nistp384','ecdh-sha2-nistp521','diffie-hellman-group14-sha256','diffie-hellman-group14-sha1'], serverHostKey: ['ssh-rsa','ecdsa-sha2-nistp256','ecdsa-sha2-nistp521','ssh-ed25519'], cipher: ['aes128-gcm@openssh.com','aes256-gcm@openssh.com','aes128-ctr','aes192-ctr','aes256-ctr'], hmac: ['hmac-sha2-256','hmac-sha2-512','hmac-sha1'] } });
    });
  } catch (e) {
    return { success: false, error: String(e) };
  }
});

// ── SFTP File Upload ────────────────────────────────────────────────────────
ipcMain.handle('upload-files-to-jetson', async (event, { host, username, password, files, targetDir }) => {
  console.log(`[SFTP] Uploading ${files.length} file(s) to ${targetDir}`);

  const conn = new Client();
  return new Promise((resolve, reject) => {
    conn.on('ready', () => {
      conn.sftp((err, sftp) => {
        if (err) { conn.end(); return reject('SFTP baslatilamadi: ' + err.message); }

        // Ensure target directory exists
        sftp.mkdir(targetDir, (mkdirErr) => {
          // Ignore error if dir already exists

          let completed = 0;
          const results = [];

          if (files.length === 0) {
            sftp.end();
            conn.end();
            return resolve({ success: true, results: [] });
          }

          for (const file of files) {
            const remotePath = targetDir + '/' + file.name;
            const data = Buffer.from(file.data, 'base64');

            const writeStream = sftp.createWriteStream(remotePath);

            writeStream.on('close', () => {
              completed++;
              results.push({ name: file.name, success: true, size: data.length });
              console.log(`[SFTP] ${file.name} uploaded (${completed}/${files.length})`);

              // Notify renderer of progress
              if (mainWindow && !mainWindow.isDestroyed()) {
                mainWindow.webContents.send('upload-progress', {
                  current: completed,
                  total: files.length,
                  fileName: file.name
                });
              }

              if (completed === files.length) {
                sftp.end();
                conn.end();
                resolve({ success: true, results });
              }
            });

            writeStream.on('error', (writeErr) => {
              completed++;
              results.push({ name: file.name, success: false, error: writeErr.message });
              console.error(`[SFTP] ${file.name} failed:`, writeErr.message);

              if (completed === files.length) {
                sftp.end();
                conn.end();
                resolve({ success: true, results });
              }
            });

            writeStream.end(data);
          }
        });
      });
    });

    conn.on('error', (err) => reject('SSH: ' + err.message));
    conn.on('keyboard-interactive', (n, i, l, p, cb) => cb([password]));
    conn.connect({ host, port: 22, username, password, tryKeyboard: true, readyTimeout: 30000, keepaliveInterval: 10000,
      algorithms: { kex: ['ecdh-sha2-nistp256','ecdh-sha2-nistp384','ecdh-sha2-nistp521','diffie-hellman-group14-sha256','diffie-hellman-group14-sha1'], serverHostKey: ['ssh-rsa','ecdsa-sha2-nistp256','ecdsa-sha2-nistp521','ssh-ed25519'], cipher: ['aes128-gcm@openssh.com','aes256-gcm@openssh.com','aes128-ctr','aes192-ctr','aes256-ctr'], hmac: ['hmac-sha2-256','hmac-sha2-512','hmac-sha1'] } });
  });
});
