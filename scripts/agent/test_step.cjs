const fs = require('fs'); eval(fs.readFileSync(__dirname + '/step.js', 'utf8') + '; globalThis.step = step;');
const NOWMS = Date.parse('2026-11-18T09:00:00Z'); // 12:00 Amman
const iso = (h, m, day) => new Date(Date.UTC(2026, 10, day || 19, h - 3, m)).toISOString();
const world = { bookings: [] };
const tAr = (s) => new Intl.DateTimeFormat('ar-u-nu-arab', { timeZone: 'Asia/Amman', hour: 'numeric', minute: '2-digit', hour12: true }).format(new Date(s));
const dAr = (s) => new Intl.DateTimeFormat('ar-u-nu-arab', { timeZone: 'Asia/Amman', weekday: 'long', day: 'numeric', month: 'long' }).format(new Date(s));
function daySlots(day) { const out = []; for (let h = 10; h < 14; h++) for (const m of [0, 20, 40]) { const s = iso(h, m, day); if (!world.bookings.some((b) => b.start === s)) out.push({ s, t: tAr(s), h }); } return out; }
function engine(c) {
  if (c.action === 'bookings') return { ok: true, count: world.bookings.length, bookings: world.bookings.map((b) => Object.assign({ timezone: 'Asia/Amman', when_ar: 'x', starts_in_minutes: 0 }, b)) };
  if (c.action === 'book') { world.lastNotes = c.notes; const b = { uid: 'u' + (world.bookings.length + 1) + Math.random().toString(36).slice(2, 5), start: c.start_iso, type: c.type }; if (world.failBook === c.type) return { ok: false, error: 'booking_failed', error_ar: 'فشل' }; world.bookings.push(b); return { ok: true, uid: b.uid }; }
  if (c.action === 'cancel') { world.bookings = world.bookings.filter((b) => b.uid !== c.uid); return { ok: true, action: 'cancel' }; }
  if (c.action === 'reschedule') { const b = world.bookings.find((x) => x.uid === c.uid); b.start = c.start_iso; b.uid = b.uid + 'r'; return { ok: true, uid: b.uid }; }
  if (c.action === 'slots') {
    const day = c.from ? Number(c.from.slice(8)) : 19; const slots = daySlots(day); const date = '2026-11-' + day;
    const base = { ok: true, type: c.type || 'clinic', timezone: 'Asia/Amman', timezone_note_ar: 'الأوقات بتوقيت الأردن' };
    if (!c.pick) return Object.assign(base, { pick: null, days: c.from ? [{ date, label_ar: dAr(slots[0].s), summary_ar: 'ملخص', slots }] : [19, 21].map((d) => ({ date: '2026-11-' + d, label_ar: dAr(iso(10, 0, d)), summary_ar: 'ملخص', slots: daySlots(d) })) });
    let want = null; if (/^\d{4}-/.test(c.pick)) want = c.pick; else { const m = c.pick.match(/(\d+):(\d+)/); if (m) want = iso(Number(m[1]), Number(m[2]), day); }
    const f = slots.find((s) => s.s === want);
    if (f) return Object.assign(base, { pick: { found: true, s: f.s, t: f.t, label_ar: dAr(f.s), date }, days: [] });
    return Object.assign(base, { pick: { found: false, nearest: slots.slice(0, 3).map((s) => ({ s: s.s, t: s.t, label_ar: dAr(s.s), date })) }, days: [] });
  }
}
let state = null;
function run(tool, a, user_text, button) {
  const ctx = { tool, phone: '4915100000199', user_text: user_text || '', button: button || '', a: a || {}, now: new Date(NOWMS).toISOString() };
  const R = []; let out;
  for (let i = 0; i < 5; i++) { out = step(ctx, state, R); if (out.done) break; R.push(engine(out.call)); }
  if (!out.done) throw new Error('no finish: ' + tool);
  state = out.done.state; const r = out.done.result;
  console.log('> ' + tool, JSON.stringify(a || {}), button || '', '\n   ', JSON.stringify(Object.assign({}, r, { card: r.card ? (r.card.kind + ':' + (r.card.buttons || r.card.rows).map((x) => x.id + '=' + x.title).join(' | ')) : undefined })).slice(0, 700), '\n    engine calls:', R.length, '| pending:', state.pending ? state.pending.kind : null, '| world:', world.bookings.map((b) => b.type + '@' + tAr(b.start)).join(', '));
  return r;
}
const assert = (c, m) => { if (!c) { console.log('   !!! ASSERT FAILED: ' + m); process.exitCode = 1; } };
let r;
r = run('find_slots', { when: 'بكرة' }); // fake engine: no pick parse -> nearest
r = run('find_slots', { when: '13:20' }); assert(r.found, 'found 13:20');
r = run('propose_booking', {}); assert(r.error === 'missing_details', 'missing details');
r = run('commit', {}, 'نعم'); assert(r.error === 'nothing_pending', 'no pending yet');
r = run('propose_booking', { first_name: 'عروة', last_name: 'ديرانية', gender: 'رجال', notes: 'ألم في البطن' }); assert(r.awaiting_confirmation && r.card, 'confirm card'); assert(state.pending.notes === 'ألم في البطن', 'notes kept in pending');
r = run('commit', {}, 'طيب بس سؤال'); assert(r.error === 'not_confirmed', 'guard holds without yes');
assert(world.bookings.length === 0, 'nothing booked before confirm');
r = run('commit', {}, '', 'confirm:yes'); assert(r.done === 'booked' && world.bookings.length === 1, 'booked on tap'); assert(world.lastNotes === 'ألم في البطن', 'notes reach the engine');
r = run('propose_booking', {}); assert(r.error === 'no_slot' || r.error === 'existing_booking', 'no second booking');
r = run('my_booking'); assert(r.count === 1, 'one booking');
r = run('propose_shift', { offset: 'ساعة بعدين' }); assert(r.error !== undefined || r.awaiting_confirmation, 'shift'); console.log('    proposed', JSON.stringify(r.proposed), 'exact', r.exact);
r = run('commit', {}, 'نعم أكيد'); assert(r.done === 'rescheduled', 'rescheduled on typed yes');
r = run('propose_shift', { offset: 'شوي' }); assert(r.error === 'no_slots_that_side', 'no later slot that day'); r = run('propose_shift', { offset: 'ابكر شوي' }); assert(r.card && r.options, 'bit earlier -> options');
const firstId = r.card.buttons[0].id;
r = run('propose_move', {}, '', firstId); assert(r.awaiting_confirmation, 'move by slot tap');
r = run('discard'); assert(!state.pending, 'discarded');
r = run('propose_move', { when: '10:40' }); assert(r.awaiting_confirmation, 'move, day inherited from booking');
r = run('commit', {}, '', 'confirm:yes'); assert(r.done === 'rescheduled', 'moved');
r = run('propose_switch', { to: 'remote' }); assert(r.awaiting_confirmation, 'switch proposed');
r = run('commit', {}, '', 'confirm:yes'); assert(r.done === 'switched' && world.bookings.length === 1 && world.bookings[0].type === 'remote', 'switched');
world.failBook = 'clinic';
r = run('propose_switch', {}); r = run('commit', {}, '', 'confirm:yes'); assert(r.error === 'switch_failed_restored' && world.bookings[0].type === 'remote', 'restore after failed switch');
world.failBook = null;
r = run('propose_cancel'); r = run('commit', {}, 'لا'); assert(r.error === 'not_confirmed', 'no is not yes');
r = run('commit', {}, '', 'confirm:yes'); assert(r.done === 'cancelled' && world.bookings.length === 0, 'cancelled');
r = run('send_choices', { body: 'في العيادة أم عن بُعد؟', options: 'في العيادة|عن بُعد بالفيديو' }); assert(r.card.buttons.length === 2, 'choices');
console.log(process.exitCode ? 'SOME TESTS FAILED' : 'ALL TESTS PASSED');
