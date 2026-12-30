// Envoi d'e-mails sans dépendance : SMTP sur TLS (port 465). Réglages dans data/secrets.json, clé « smtp ».
'use strict';

const tls = require('tls');
const store = require('./store');

const conf = () => store.secrets().smtp || null;
const ready = () => !!(conf() && conf().user && conf().pass);
const b64 = (s) => Buffer.from(s).toString('base64');
const head = (s) => '=?UTF-8?B?' + b64(s) + '?=';

function send(to, subject, html, text) {
  const c = conf();
  return new Promise((ok, ko) => {
    const sock = tls.connect({ host: c.host || 'smtp.gmail.com', port: c.port || 465, servername: c.host || 'smtp.gmail.com' });
    let buffer = '', wait = null;
    const fail = (e) => { sock.destroy(); ko(e); };
    sock.setTimeout(20000, () => fail(new Error('le serveur d’e-mail ne répond pas')));
    sock.on('error', fail);
    sock.on('data', (d) => {
      buffer += d;
      const end = /(^|\n)(\d{3}) [^\n]*\r\n$/.exec(buffer);
      if (end && wait) { const w = wait; wait = null; buffer = ''; w(+end[2]); }
    });
    const step = (line, expected) => new Promise((next, no) => {
      wait = (code) => (code === expected ? next() : no(new Error('refus du serveur d’e-mail (' + code + ')')));
      if (line !== null) sock.write(line + '\r\n');
    });
    const part = (type, body) => '--bostream\r\nContent-Type: ' + type + '; charset=utf-8\r\nContent-Transfer-Encoding: base64\r\n\r\n' + b64(body).replace(/.{76}/g, '$&\r\n') + '\r\n';
    const message = ['From: ' + head('Bostream') + ' <' + c.user + '>', 'To: <' + to + '>', 'Subject: ' + head(subject), 'Date: ' + new Date().toUTCString(),
      'Message-ID: <' + store.id(20) + '@bostream.local>', 'MIME-Version: 1.0', 'Content-Type: multipart/alternative; boundary=bostream', '', ''].join('\r\n') +
      part('text/plain', text) + part('text/html', html) + '--bostream--';
    (async () => {
      await step(null, 220);
      await step('EHLO bostream', 250);
      await step('AUTH PLAIN ' + b64('\0' + c.user + '\0' + c.pass.replace(/\s/g, '')), 235);
      await step('MAIL FROM:<' + c.user + '>', 250);
      await step('RCPT TO:<' + to + '>', 250);
      await step('DATA', 354);
      await step(message + '\r\n.', 250);
      sock.end('QUIT\r\n');
      ok();
    })().catch(fail);
  });
}

module.exports = { send, ready };
