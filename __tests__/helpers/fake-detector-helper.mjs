// A stand-in for scripts/privacy/openmed_helper.py that speaks the same line protocol. For tests of the client only.
// It reports a PERSON entity for the word "Maria", an error for "BOOM", never answers for "HANG", and exits for "EXIT".
import readline from 'node:readline';

if (process.env.FAKE_NEVER_READY === '1') {
  setInterval(() => undefined, 1000);
} else if (process.env.FAKE_LOAD_FAILS === '1') {
  console.log(JSON.stringify({ ready: false, error: 'OSError' }));
  process.exit(2);
} else {
  console.log(JSON.stringify({ ready: true, model: 'fake', revision: 'none' }));
  const rl = readline.createInterface({ input: process.stdin });
  rl.on('line', line => {
    const { id, text } = JSON.parse(line);
    if (text.includes('EXIT')) process.exit(1);
    if (text.includes('HANG')) return;
    if (text.includes('BOOM')) return console.log(JSON.stringify({ id, error: 'ValueError' }));
    const at = text.indexOf('Maria');
    const entities = at >= 0 ? [{ label: 'PERSON', start: at, end: at + 5, score: 0.99 }] : [];
    console.log(JSON.stringify({ id, entities }));
  });
}
