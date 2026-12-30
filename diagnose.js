const HOST = process.env.JETSON_HOST || '192.168.55.1';
const USER = process.env.JETSON_USER || 'nvidia';
const PASS = process.env.JETSON_PASS;

if (!PASS) {
  console.error('Error: JETSON_PASS environment variable is required.');
  console.error('Set JETSON_HOST (optional), JETSON_USER (optional), and JETSON_PASS before running diagnose.js.');
  process.exit(1);
}

const { Client } = require('ssh2');

function sshExec(conn, cmd) {
  return new Promise((resolve, reject) => {
    conn.exec(cmd, (err, stream) => {
      if (err) return reject(err);
      let out = '';
      stream.on('data', (d) => { out += d.toString(); });
      stream.stderr.on('data', (d) => { out += d.toString(); });
      stream.on('close', () => resolve(out.trim()));
    });
  });
}

async function diagnose() {
  const conn = new Client();
  
  conn.on('ready', async () => {
    console.log('=== SSH BAGLANTI BASARILI ===\n');

    try {
      // 1. X server process
      console.log('--- 1. X Server Processes ---');
      const xproc = await sshExec(conn, 'ps aux | grep -iE "xorg|xwayland|gdm|lightdm|sddm" | grep -v grep');
      console.log(xproc || '(bos - hicbir X server calismıyor!)');

      // 2. Display sockets
      console.log('\n--- 2. X11 Display Sockets ---');
      const sockets = await sshExec(conn, 'ls -la /tmp/.X11-unix/ 2>/dev/null');
      console.log(sockets || '(bos - hicbir display yok!)');

      // 3. DISPLAY env
      console.log('\n--- 3. DISPLAY env variable ---');
      const disp = await sshExec(conn, 'echo $DISPLAY');
      console.log('DISPLAY=' + (disp || '(bos)'));

      // 4. Auth files
      console.log('\n--- 4. Xauthority Files ---');
      const auth = await sshExec(conn, `echo "${PASS}" | sudo -S bash -c '
        echo "--- /run/user/ ---";
        find /run/user -name "Xauthority" -o -name ".mutter-Xwaylandauth*" 2>/dev/null;
        echo "--- home ---";
        ls -la /home/${USER}/.Xauthority 2>/dev/null || echo "(yok)";
        echo "--- GDM ---";
        ls -la /run/user/1000/gdm/Xauthority 2>/dev/null || echo "(yok)";
        echo "--- lightdm ---";
        ls -la /var/run/lightdm/ 2>/dev/null || echo "(yok)";
      '`);
      console.log(auth);

      // 5. Display manager
      console.log('\n--- 5. Display Manager ---');
      const dm = await sshExec(conn, 'cat /etc/X11/default-display-manager 2>/dev/null || systemctl list-units --type=service | grep -iE "gdm|lightdm|sddm" 2>/dev/null');
      console.log(dm || '(bulunamadi)');

      // 6. Session type (X11 vs Wayland)
      console.log('\n--- 6. Session Type ---');
      const session = await sshExec(conn, `echo "${PASS}" | sudo -S bash -c '
        echo "loginctl sessions:";
        loginctl list-sessions --no-legend 2>/dev/null;
        echo "";
        for s in $(loginctl list-sessions --no-legend 2>/dev/null | awk "{print \\$1}"); do
          echo "Session $s:";
          loginctl show-session $s -p Type -p Display -p Remote -p Service -p State 2>/dev/null;
          echo "";
        done;
        echo "XDG_SESSION_TYPE: $(cat /proc/$(pgrep -u ${USER} -x gnome-session 2>/dev/null || pgrep -u ${USER} -x bash 2>/dev/null | head -1)/environ 2>/dev/null | tr "\\0" "\\n" | grep XDG_SESSION_TYPE || echo "bilinmiyor")";
      '`);
      console.log(session);

      // 7. x11vnc available?
      console.log('\n--- 7. x11vnc Version ---');
      const vnc = await sshExec(conn, 'x11vnc -version 2>&1 | head -3');
      console.log(vnc || '(x11vnc yuklu degil!)');

      // 8. Test display access
      console.log('\n--- 8. Display Access Test ---');
      const socks = await sshExec(conn, 'ls /tmp/.X11-unix/ 2>/dev/null');
      const displayNums = socks.split('\n').filter(f => f.startsWith('X')).map(f => f.replace('X', ''));
      
      if (displayNums.length === 0) {
        console.log('HICBIR DISPLAY BULUNAMADI! Jetson ekrani acik degil.');
      } else {
        for (const dNum of displayNums) {
          // Try each auth with each display
          const authFiles = await sshExec(conn, `echo "${PASS}" | sudo -S bash -c 'find /run/user -name "Xauthority" -o -name ".mutter-Xwaylandauth*" 2>/dev/null; echo "/home/${USER}/.Xauthority"'`);
          const auths = authFiles.split('\n').filter(a => a.trim());
          
          for (const authFile of auths) {
            const test = await sshExec(conn, `echo "${PASS}" | sudo -S bash -c 'DISPLAY=:${dNum} XAUTHORITY=${authFile} xdpyinfo 2>&1 | head -5'`);
            const ok = test.includes('dimensions') ? '✓ CALISIYOR' : '✗ BASARISIZ';
            console.log(`  display=:${dNum} auth=${authFile} => ${ok}`);
            if (test.includes('dimensions')) {
              console.log(`    ${test.split('\n').find(l => l.includes('dimensions')) || ''}`);
            }
          }
        }
      }

      // 9. Try x11vnc -find
      console.log('\n--- 9. x11vnc -find Test ---');
      const findTest = await sshExec(conn, `echo "${PASS}" | sudo -S timeout 10 x11vnc -find -nopw -once 2>&1 | head -20`);
      console.log(findTest || '(sonuc yok)');

      // 10. Network interface for USB
      console.log('\n--- 10. USB Network (l4tbr0) ---');
      const net = await sshExec(conn, 'ip addr show l4tbr0 2>/dev/null || ip addr show usb0 2>/dev/null || echo "(USB network interface bulunamadi)"');
      console.log(net);

    } catch (e) {
      console.error('HATA:', e.message || e);
    }

    conn.end();
  });

  conn.on('error', (err) => {
    console.error('SSH BAGLANTI HATASI:', err.message);
    console.log('\nJetson cihazina SSH ile baglanilamiyor.');
    console.log('- IP adresi dogru mu? (192.168.55.1)');
    console.log('- USB kablosu takili mi?');
    console.log('- Kullanici adi/sifre dogru mu?');
  });

  conn.on('keyboard-interactive', (n, i, l, p, cb) => cb([PASS]));
  
  conn.connect({
    host: HOST,
    port: 22,
    username: USER,
    password: PASS,
    tryKeyboard: true,
    readyTimeout: 30000,
    algorithms: {
      kex: ['ecdh-sha2-nistp256','ecdh-sha2-nistp384','ecdh-sha2-nistp521','diffie-hellman-group14-sha256','diffie-hellman-group14-sha1','diffie-hellman-group1-sha1'],
      serverHostKey: ['ssh-rsa','ecdsa-sha2-nistp256','ecdsa-sha2-nistp521','ssh-ed25519'],
      cipher: ['aes128-gcm@openssh.com','aes256-gcm@openssh.com','aes128-ctr','aes192-ctr','aes256-ctr'],
      hmac: ['hmac-sha2-256','hmac-sha2-512','hmac-sha1']
    }
  });
}

diagnose();
