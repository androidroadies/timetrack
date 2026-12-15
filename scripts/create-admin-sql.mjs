import { pbkdf2Sync, randomBytes } from 'node:crypto';
import { emitKeypressEvents } from 'node:readline';

const [emailArg, nameArg] = process.argv.slice(2);
const email = emailArg?.trim().toLowerCase();
const name = nameArg?.trim();
if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || !name || !process.stdin.isTTY) {
  console.error('Usage from an interactive terminal: node scripts/create-admin-sql.mjs email "Admin Name"');
  process.exit(1);
}
emitKeypressEvents(process.stdin);
process.stdin.setRawMode(true);
process.stdin.resume();
process.stderr.write('Admin password (12–128 characters, hidden): ');
let password = '';
process.stdin.on('keypress', (value, key) => {
  if (key?.ctrl && key.name === 'c') process.exit(1);
  if (key?.name === 'backspace') { password = password.slice(0, -1); return; }
  if (key?.name !== 'return' && key?.name !== 'enter') {
    if (value && !key?.ctrl && !key?.meta && password.length < 128) password += value;
    return;
  }
  process.stdin.setRawMode(false);
  process.stdin.pause();
  process.stderr.write('\n');
  if (password.length < 12 || password.length > 128) {
    console.error('Password must contain 12–128 characters.');
    process.exitCode = 1;
    return;
  }
  const salt = randomBytes(16).toString('hex');
  const hash = pbkdf2Sync(password, salt, 600000, 32, 'sha256').toString('hex');
  const id = randomBytes(16).toString('hex');
  const quote = s => "'" + s.replaceAll("'", "''") + "'";
  console.log('insert into public.approved_users (user_id, name, email, role, status, password_hash, password_salt) values (' +
    [id, name, email, 'admin', 'active', hash, salt].map(quote).join(', ') + ');');
  password = '';
});
