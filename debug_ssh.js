const HOST = process.env.JETSON_HOST || '192.168.55.1';
const USER = process.env.JETSON_USER || 'nvidia';
const PASS = process.env.JETSON_PASS;

if (!PASS) {
  console.error('Error: JETSON_PASS environment variable is required.');
  console.error('Set JETSON_HOST (optional), JETSON_USER (optional), and JETSON_PASS before running debug_ssh.js.');
  process.exit(1);
}

const { Client } = require('ssh2');

const conn = new Client();
conn.on('ready', () => {
  console.log('Client :: ready');
  conn.exec(`echo "${PASS}" | sudo -S x11vnc -find -auth /run/user/1000/gdm/Xauthority`, (err, stream) => {
    if (err) throw err;
    stream.on('close', (code, signal) => {
      console.log('Stream :: close :: code: ' + code + ', signal: ' + signal);
      conn.end();
    }).on('data', (data) => {
      console.log('STDOUT: ' + data);
    }).stderr.on('data', (data) => {
      console.log('STDERR: ' + data);
    });
  });
}).connect({
  host: HOST,
  port: 22,
  username: USER,
  password: PASS,
  tryKeyboard: true
});
