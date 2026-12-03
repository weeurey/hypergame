// On the TV: register with HyperHDR at an unused priority, read the reply, then clear. No image sent.
const net = require('net'), fb = require('./fb');
const s = net.connect(19400, '127.0.0.1');
const f = new fb.Framer(m => { console.log('reply', JSON.stringify(fb.parseReply(m))); });
s.on('data', d => f.push(d));
s.on('connect', () => { s.write(fb.encodeRegister('HyperGame-probe', 199)); setTimeout(() => { s.write(fb.encodeClear(199)); }, 500); setTimeout(() => { s.end(); }, 1200); });
s.on('close', () => console.log('closed'));
s.on('error', e => console.log('error', e.message));
