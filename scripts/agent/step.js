// Agent Tools — the pure decision function behind every tool of the WhatsApp agent (Scope A3′).
// step(ctx, state, R) is called once before any engine call and again after each engine result.
// ctx   { tool, phone, user_text, button, a: {type, when, hint, first_name, last_name, gender, notes, offset, to, body, options}, now }
// state the patient's meta:agent record (or null)
// R     results of the engine calls made so far, in order (Dads Clinic-Booking Tools: slots | book | bookings | cancel | reschedule)
// Returns { call: {...engine inputs} } or { done: { result, state } }. No $ access inside; no network.
// The model never does date or time arithmetic: every time below is computed here and returned as words.
function step(ctx, state0, R) {
  const NL = String.fromCharCode(10);
  const NOW = new Date(ctx.now);
  const S = (v) => (v == null ? '' : String(v).trim());
  const AR_DIG = '٠١٢٣٤٥٦٧٨٩';
  const toAr = (v) => String(v).replace(/[0-9]/g, (d) => AR_DIG[Number(d)]);
  const normAr = (s) => S(s).toLowerCase().replace(/[ً-ْـ]/g, '').replace(/[أإآ]/g, 'ا').replace(/ى/g, 'ي').replace(/ة/g, 'ه').replace(/[٠-٩]/g, (d) => String(AR_DIG.indexOf(d)));
  const TYPE_AR = { clinic: 'موعد في العيادة', remote: 'استشارة عن بُعد بالفيديو' };
  const RECEPTION = '0798872899';
  const BOOKINGS_URL = 'https://abuobaydatajjarrah.com/bookings/';
  const state = Object.assign({ v: 1, pending: null, focus: null, patient: {}, tz: null, existing: [], stalls: 0 }, state0 || {});
  state.patient = Object.assign({}, state.patient || {});
  const a = ctx.a || {};
  const btn = S(ctx.button);

  const validTz = (z) => { try { new Intl.DateTimeFormat('en-US', { timeZone: z }); return true; } catch (e) { return false; } };
  const ymdIn = (tz, d) => new Intl.DateTimeFormat('en-CA', { timeZone: validTz(tz) ? tz : 'Asia/Amman', year: 'numeric', month: '2-digit', day: '2-digit' }).format(d);
  const dayAr = (tz, d) => new Intl.DateTimeFormat('ar-u-nu-arab', { timeZone: validTz(tz) ? tz : 'Asia/Amman', weekday: 'long', day: 'numeric', month: 'long' }).format(d);
  const timeAr = (tz, d) => new Intl.DateTimeFormat('ar-u-nu-arab', { timeZone: validTz(tz) ? tz : 'Asia/Amman', hour: 'numeric', minute: '2-digit', hour12: true }).format(d);
  const isIso = (s) => /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/.test(S(s)) && !isNaN(new Date(S(s)).getTime());

  // "in about …" — the approximate phrase for the conversation; the exact time goes on the card
  function inAbout(target) {
    const mins = Math.round((new Date(target).getTime() - NOW.getTime()) / 60000);
    if (mins < 0) return 'مضى وقته';
    if (mins < 8) return 'بعد دقائق';
    if (mins < 50) return 'بعد حوالي ' + toAr(Math.round(mins / 5) * 5) + ' دقيقة';
    if (mins < 90) return 'بعد حوالي ساعة';
    if (mins < 150) return 'بعد حوالي ساعتين';
    const h = Math.round(mins / 60);
    if (h <= 10) return 'بعد حوالي ' + toAr(h) + ' ساعات';
    if (h < 22) return 'بعد حوالي ' + toAr(h) + ' ساعة';
    if (h < 36) return 'بعد حوالي يوم';
    const d = Math.round(mins / 1440);
    if (d === 2) return 'بعد يومين';
    if (d <= 10) return 'بعد ' + toAr(d) + ' أيام';
    return 'بعد ' + toAr(d) + ' يومًا';
  }
  const hasDay = (t) => /اليوم|النهارده|بكره|بكرا|غدا|(^|\s)غد(\s|$)|الاحد|الاثنين|الاتنين|الثلاثاء|الثلاثا|التلات|الاربعاء|الاربعا|الخميس|الجمعه|السبت|\d{1,2}\s*[\/\-\.]\s*\d{1,2}|\d{4}-\d{2}-\d{2}|today|tomorrow|next_week|الاسبوع/.test(normAr(t));
  const isRelative = (t) => /بعد\s*(نص|نصف|ربع|ثلث)?\s*(ساعه|ساعتين|\d+\s*ساعات?|\d+\s*دقيق|شوي|قليل)|(^|\s)(هلا|هلق|الان|حالا|فورا)(\s|$)|اقرب (موعد|وقت)|اول (موعد|وقت)|asap|now/.test(normAr(t));
  function parseOffset(t) {
    const n = normAr(t);
    if (!n) return null;
    const dir = /(قبل|ابكر|بكير|اقدم|قدم|earlier|sooner|before)/.test(n) ? -1 : 1;
    let mins = null, m;
    if (/ساعتين/.test(n)) mins = 120;
    else if ((m = n.match(/(\d+)\s*ساع/))) mins = Number(m[1]) * 60;
    else if (/ساعه\s*و\s*(نص|نصف)/.test(n)) mins = 90;
    else if (/(نص|نصف)\s*ساعه/.test(n)) mins = 30;
    else if (/ربع\s*ساعه/.test(n)) mins = 15;
    else if (/ثلث\s*ساعه/.test(n)) mins = 20;
    else if ((m = n.match(/(\d+)\s*(دقيق|دقايق|min)/))) mins = Number(m[1]);
    else if (/ساعه|hour/.test(n)) mins = 60;
    else if (/half/.test(n)) mins = 30;
    if (mins == null) { if (/شوي|قليل|a bit|a little|بعدين|later|اخر|اخره|ابكر|بكير|earlier/.test(n)) return { bit: true, dir }; return null; }
    return { bit: false, dir, mins };
  }
  const saidYes = (t) => { const u = normAr(t); return /(^|\s|،|,)(نعم|اي|ايوه|ايوا|اه|اكيد|بالتاكيد|تمام|موافق|موافقه|اوك|اوكي|ok|okay|yes|صح|ماشي|اكد|اؤكد|بأكد|باكد|ثبت|ثبته|احجز|احجزه|خلص|يناسبني|مناسب)(\s|،|,|\.|!|$)/.test(u) && !/(^|\s)(لا|مو|مش|ما|ليس|لأ|لاء)(\s)/.test(u.slice(0, 12)); };
  function gender(v) { const g = normAr(v); if (!g) return ''; if (/انثي|female|(^|\s)f(\s|$)|مرا|سيده|بنت|woman|girl|امراه/.test(g)) return 'أنثى'; if (/ذكر|male|(^|\s)m(\s|$)|رجل|رجال|زلمه|شب|ولد|man|boy/.test(g)) return 'ذكر'; return ''; }

  const engine = (f) => ({ call: Object.assign({ action: '', phone: ctx.phone, type: '', from: '', to: '', hint: '', pick: '', timezone: '', start_iso: '', first_name: '', last_name: '', gender: '', notes: '', trusted: '', uid: '' }, f) });
  const done = (result) => { state.updated = NOW.toISOString(); return { done: { result, state } }; };
  const fail = (error, error_ar, extra) => done(Object.assign({ ok: false, error, error_ar }, extra || {}));
  const engineFail = (r) => fail((r && r.error) || 'tool_error', (r && r.error_ar) || ('تعذّر إتمام الطلب الآن. يمكن الحجز من ' + BOOKINGS_URL + ' أو الاتصال بالعيادة على ' + RECEPTION + '.'), r && r.detail ? { detail: String(r.detail).slice(0, 200) } : {});
  const upcoming = (r) => (r && r.ok && Array.isArray(r.bookings) ? r.bookings : []).filter((b) => b && b.start && new Date(b.start).getTime() > NOW.getTime());
  function rememberExisting(list) { state.existing = list.map((b) => ({ uid: b.uid, start: b.start, type: b.type, timezone: b.timezone })); }
  const describe = (b) => { const tz = b.timezone || 'Asia/Amman'; const d = new Date(b.start); return { type: b.type, type_ar: TYPE_AR[b.type] || TYPE_AR.clinic, day: dayAr(tz, d), time: timeAr(tz, d), in_about: inAbout(b.start) }; };
  const slotOut = (tz, s) => ({ day: dayAr(tz, new Date(s)), time: timeAr(tz, new Date(s)), in_about: inAbout(s) });
  const buttons = (body, pairs, fixed) => ({ kind: 'buttons', fixed: !!fixed, body, buttons: pairs.slice(0, 3).map((p) => ({ id: p[0], title: String(p[1]).slice(0, 20) })) });
  const list = (body, rows, label) => ({ kind: 'list', fixed: false, body, label: String(label || 'اختر').slice(0, 20), rows: rows.slice(0, 10).map((r) => ({ id: String(r.id).slice(0, 200), title: String(r.title).slice(0, 24), desc: r.desc ? String(r.desc).slice(0, 72) : '' })) });
  function slotCard(type, tz, items, body) {
    const sameDay = items.every((s) => ymdIn(tz, new Date(s)) === ymdIn(tz, new Date(items[0])));
    if (items.length <= 3 && sameDay) return buttons(body, items.map((s) => ['slot:' + type + ':' + new Date(s).toISOString(), timeAr(tz, new Date(s))]), false);
    return list(body, items.map((s) => ({ id: 'slot:' + type + ':' + new Date(s).toISOString(), title: timeAr(tz, new Date(s)), desc: dayAr(tz, new Date(s)) })), 'اختر الوقت');
  }
  function setPending(p) { state.pending = Object.assign({ at: NOW.toISOString() }, p); }
  const confirmCard = (body, yes, no) => buttons(body, [['confirm:yes', yes], ['confirm:no', no]], true);
  const AWAIT = 'أُرسلت بطاقة التأكيد للمريض مع هذا الرد. اكتب جملة قصيرة جدًا فقط، ولا تقل إن شيئًا تم؛ لا يُنفَّذ شيء قبل أن يضغط المريض زر التأكيد أو يكتب نعم.';
  function names() {
    const first = S(a.first_name) || S(state.patient.first), last = S(a.last_name) || S(state.patient.last), g = gender(a.gender) || S(state.patient.gender);
    if (first) state.patient.first = first; if (last) state.patient.last = last; if (g) state.patient.gender = g;
    if (S(a.notes)) state.patient.notes = S(a.notes).slice(0, 400);
    const missing = []; if (!first) missing.push('الاسم الأول'); if (!last) missing.push('اسم العائلة'); if (!g) missing.push('الجنس (ذكر أم أنثى)');
    return { first, last, g, missing, notes: S(state.patient.notes) };
  }
  const btnSlot = btn.indexOf('slot:') === 0 ? { type: btn.split(':')[1] === 'remote' ? 'remote' : 'clinic', iso: btn.split(':').slice(2).join(':') } : null;
  const btnDay = btn.indexOf('day:') === 0 ? { type: btn.split(':')[1] === 'remote' ? 'remote' : 'clinic', ymd: btn.split(':')[2] } : null;
  const tool = S(ctx.tool);

  // ---------------------------------------------------------------- find_slots
  if (tool === 'find_slots') {
    if (R.length === 0) {
      let type = a.type === 'remote' || a.type === 'clinic' ? a.type : ((state.focus && state.focus.type) || 'clinic');
      let when = S(a.when), from = '', to = '';
      if (btnSlot && isIso(btnSlot.iso)) { type = btnSlot.type; when = btnSlot.iso; }
      else if (btnDay) { type = btnDay.type; from = btnDay.ymd; to = btnDay.ymd; when = ''; }
      else if (when && !isIso(when) && !hasDay(when) && !isRelative(when) && state.focus && state.focus.date && state.focus.date >= ymdIn((state.focus && state.focus.tz) || 'Asia/Amman', NOW)) { from = state.focus.date; to = state.focus.date; }
      return engine({ action: 'slots', type, pick: when, from, to, hint: S(a.hint), timezone: type === 'remote' && state.tz ? state.tz : '' });
    }
    const r = R[0] || {};
    if (r.needs_hint) return done({ ok: false, error: 'needs_timezone', ask_patient_ar: r.question_ar, note_ar: 'اسأل المريض هذا السؤال كما هو، ثم أعد استدعاء find_slots مع إجابته في hint.' });
    if (!r.ok) return engineFail(r);
    const tz = r.timezone || 'Asia/Amman'; const type = r.type === 'remote' ? 'remote' : 'clinic';
    // a time counted from now ("in an hour") on a day with nothing left: read the coming days and offer the earliest slots
    const nothingToday = r.pick && !r.pick.found && !(Array.isArray(r.pick.nearest) && r.pick.nearest.length) && isRelative(S(a.when));
    if (nothingToday && R.length === 1) return engine({ action: 'slots', type, hint: S(a.hint), timezone: type === 'remote' && state.tz ? state.tz : '' });
    if (nothingToday) {
      const r2 = R[1] || {}; const firstDay = (r2.ok && Array.isArray(r2.days) ? r2.days : []).filter((d) => d.slots && d.slots.length)[0];
      if (type === 'remote') state.tz = tz;
      if (!firstDay) return done({ ok: true, type, type_ar: TYPE_AR[type], found: false, days: [], note_ar: 'لا مواعيد متاحة في الأيام القادمة.' });
      const items = firstDay.slots.slice(0, 3).map((x) => x.s);
      state.focus = { type, tz, date: firstDay.date };
      return done({ ok: true, type, type_ar: TYPE_AR[type], times_note_ar: r.timezone_note_ar, found: false, nothing_at_requested_time: true, earliest: items.map((x) => slotOut(tz, x)), card: slotCard(type, tz, items, 'أقرب المواعيد المتاحة (' + firstDay.label_ar + '):'), note_ar: 'لا يوجد موعد متاح في الوقت الذي طلبه المريض (اليوم انتهت مواعيده أو لا مواعيد فيه). أُرفقت أزرار بأقرب المواعيد المتاحة؛ قل ذلك بجملة قصيرة واذكر اليوم.' });
    }
    if (type === 'remote') state.tz = tz;
    const hasBooking = (state.existing || []).some((b) => new Date(b.start).getTime() > NOW.getTime());
    const base = { ok: true, type, type_ar: TYPE_AR[type], times_note_ar: r.timezone_note_ar };
    if (r.pick && r.pick.found) {
      state.focus = { type, tz, date: r.pick.date, s: r.pick.s, t: r.pick.t, label_ar: r.pick.label_ar, note: type === 'remote' ? S(r.timezone_note_ar) : '' };
      return done(Object.assign(base, { found: true, slot: slotOut(tz, r.pick.s), next_ar: hasBooking ? 'للمريض موعد قائم: لنقله إلى هذا الوقت استدع propose_move (اترك when فارغًا).' : 'الوقت متاح ومحفوظ. إن كان الاسم الأول واسم العائلة والجنس معروفة فاستدع propose_booking الآن، وإلا فاطلب الناقص.' }));
    }
    if (r.pick && Array.isArray(r.pick.nearest) && r.pick.nearest.length) {
      const items = r.pick.nearest.map((n) => n.s);
      state.focus = { type, tz, date: r.pick.nearest[0].date };
      return done(Object.assign(base, { found: false, understood: !r.pick.unparsed, nearest: items.map((s) => slotOut(tz, s)), card: slotCard(type, tz, items, 'أقرب الأوقات المتاحة:'), note_ar: 'الوقت المطلوب غير متاح بالضبط. أُرفقت أزرار بأقرب الأوقات؛ اكتب جملة قصيرة تعرضها ولا تسرد غيرها.' }));
    }
    const days = Array.isArray(r.days) ? r.days : [];
    if (!days.length) return done(Object.assign(base, { found: false, days: [], note_ar: 'لا مواعيد متاحة في المدى المطلوب' + ((r.days_without_slots_ar || []).length ? (' (' + r.days_without_slots_ar.join('، ') + ')') : '') + '. اعرض أيامًا أخرى.' }));
    if (days.length === 1) {
      const d = days[0]; state.focus = { type, tz, date: d.date };
      const out = Object.assign(base, { day: d.label_ar, summary: d.summary_ar, times: d.slots.map((s) => s.t) });
      if (d.slots.length <= 10) out.card = slotCard(type, tz, d.slots.map((s) => s.s), d.label_ar + ':'); else out.note_ar = 'اعرض ملخص اليوم واسأل المريض أي وقت يناسبه؛ لا تسرد كل الأوقات.';
      return done(out);
    }
    state.focus = { type, tz };
    return done(Object.assign(base, { days: days.map((d) => ({ day: d.label_ar, summary: d.summary_ar })), days_without_slots: r.days_without_slots_ar || [], card: list('الأيام المتاحة (' + TYPE_AR[type] + '):', days.map((d) => ({ id: 'day:' + type + ':' + d.date, title: d.label_ar, desc: d.summary_ar })), 'اختر اليوم'), note_ar: 'أُرفقت قائمة بالأيام؛ اكتب جملة قصيرة تدعو المريض للاختيار أو لكتابة اليوم والوقت.' }));
  }

  // ---------------------------------------------------------------- my_booking
  if (tool === 'my_booking') {
    if (R.length === 0) return engine({ action: 'bookings' });
    const r = R[0] || {}; if (!r.ok) return engineFail(r);
    const up = upcoming(r); rememberExisting(up);
    return done({ ok: true, count: up.length, bookings: up.map(describe), manage_url: BOOKINGS_URL, note_ar: up.length ? 'اذكر الموعد كما هو (day و time) والوقت المتبقي كما في in_about.' : 'لا مواعيد قادمة لهذا الرقم.' });
  }

  // ---------------------------------------------------------------- propose_booking
  if (tool === 'propose_booking') {
    if (R.length === 0) {
      const f = state.focus;
      if (!f || !f.s) return fail('no_slot', 'لا يوجد وقت مختار بعد. استدع find_slots مع كلام المريض عن اليوم والوقت أولًا.');
      if (new Date(f.s).getTime() < NOW.getTime() + 45 * 60000) return fail('too_soon', 'هذا الوقت أقرب من ٤٥ دقيقة أو مضى؛ اعرض وقتًا آخر عبر find_slots.');
      const n = names();
      if (n.missing.length) return fail('missing_details', 'ينقص للحجز: ' + n.missing.join('، ') + '. اطلبها من المريض ثم أعد استدعاء propose_booking.', { slot_kept: slotOut(f.tz, f.s) });
      return engine({ action: 'bookings' });
    }
    const r = R[0] || {}; if (!r.ok) return engineFail(r);
    const up = upcoming(r); rememberExisting(up);
    if (up.length) return fail('existing_booking', 'للمريض موعد قائم ولا يُحجز له موعد ثانٍ. لنقل الموعد استدع propose_move، ولتأخيره أو تقديمه بمقدار propose_shift، ولتحويل نوعه propose_switch، ولإلغائه propose_cancel.', { existing: describe(up[0]) });
    const f = state.focus, n = names();
    setPending({ kind: 'book', type: f.type, s: f.s, tz: f.tz, first: n.first, last: n.last, gender: n.g, notes: n.notes });
    const o = slotOut(f.tz, f.s);
    return done({ ok: true, awaiting_confirmation: true, proposed: Object.assign({ type_ar: TYPE_AR[f.type] }, o), card: confirmCard('الموعد: ' + TYPE_AR[f.type] + NL + o.day + ' الساعة ' + o.time + (f.type === 'remote' && f.note ? (NL + f.note) : '') + NL + 'باسم ' + n.first + ' ' + n.last + (n.notes ? (NL + 'سبب الزيارة: ' + n.notes.slice(0, 160)) : '') + NL + 'هل تؤكد؟', 'نعم، ثبّت الموعد', 'لا، تراجع'), note_ar: AWAIT });
  }

  // ---------------------------------------------------------------- propose_move / propose_shift
  if (tool === 'propose_move' || tool === 'propose_shift') {
    if (R.length === 0) return engine({ action: 'bookings' });
    const r0 = R[0] || {}; if (!r0.ok) return engineFail(r0);
    const up = upcoming(r0); rememberExisting(up);
    if (!up.length) return fail('no_booking', 'لا يوجد موعد قائم لهذا الرقم. لحجز موعد جديد استدع find_slots.');
    const b = up[0]; const tz = b.timezone || 'Asia/Amman'; const bStart = new Date(b.start).getTime();
    const off = tool === 'propose_shift' ? parseOffset(a.offset) : null;
    if (R.length === 1) {
      if (tool === 'propose_shift') {
        if (!off) return fail('offset_not_understood', 'لم يُفهم مقدار التأخير أو التقديم. اسأل المريض: بكم تريد تأخير الموعد أو تقديمه؟', { existing: describe(b) });
        const target = off.bit ? new Date(bStart) : new Date(bStart + off.dir * off.mins * 60000);
        const day = ymdIn(tz, target);
        return engine({ action: 'slots', type: b.type, from: day, to: day, timezone: b.type === 'remote' ? tz : '' });
      }
      let when = S(a.when), from = '', to = '';
      if (btnSlot && isIso(btnSlot.iso)) when = btnSlot.iso;
      else if (!when && state.focus && state.focus.s) when = state.focus.s;
      if (!when) return fail('missing_time', 'إلى أي يوم أو وقت يريد المريض نقل موعده؟ اسأله ثم أعد الاستدعاء مع كلامه في when.', { existing: describe(b) });
      if (!isIso(when) && !hasDay(when) && !isRelative(when)) { from = ymdIn(tz, new Date(b.start)); to = from; }
      return engine({ action: 'slots', type: b.type, pick: when, from, to, timezone: b.type === 'remote' ? tz : '' });
    }
    const r = R[1] || {}; if (!r.ok) return engineFail(r);
    const propose = (s) => {
      setPending({ kind: 'reschedule', uid: b.uid, type: b.type, s, tz });
      state.focus = { type: b.type, tz, date: ymdIn(tz, new Date(s)), s };
      const o = slotOut(tz, s), old = describe(b);
      return { proposed: o, card: confirmCard('نقل موعدك (' + old.type_ar + ')' + NL + 'من: ' + old.day + ' الساعة ' + old.time + NL + 'إلى: ' + o.day + ' الساعة ' + o.time + NL + 'هل تؤكد؟', 'نعم، انقل الموعد', 'لا، أبقِه') };
    };
    if (tool === 'propose_shift') {
      const all = []; for (const d of (r.days || [])) for (const s of (d.slots || [])) { const t = new Date(s.s).getTime(); if (t !== bStart && t > NOW.getTime() + 45 * 60000) all.push(t); }
      all.sort((x, y) => x - y);
      if (!all.length) return fail('no_slots_that_day', 'لا أوقات أخرى متاحة في ذلك اليوم. اعرض على المريض يومًا آخر عبر propose_move.', { existing: describe(b) });
      if (off.bit) {
        const side = off.dir > 0 ? all.filter((t) => t > bStart).slice(0, 3) : all.filter((t) => t < bStart).slice(-3);
        if (!side.length) return fail('no_slots_that_side', off.dir > 0 ? 'لا أوقات متاحة بعد موعده في اليوم نفسه. اعرض يومًا آخر عبر propose_move.' : 'لا أوقات متاحة قبل موعده في اليوم نفسه. اعرض يومًا آخر عبر propose_move.', { existing: describe(b) });
        if (side.length === 1) { const p = propose(new Date(side[0]).toISOString()); return done(Object.assign({ ok: true, awaiting_confirmation: true, existing: describe(b), note_ar: AWAIT }, p)); }
        state.focus = { type: b.type, tz, date: ymdIn(tz, new Date(side[0])) };
        return done({ ok: true, existing: describe(b), options: side.map((t) => slotOut(tz, t)), card: slotCard(b.type, tz, side.map((t) => new Date(t).toISOString()), off.dir > 0 ? 'أقرب الأوقات بعد موعدك:' : 'أقرب الأوقات قبل موعدك:'), note_ar: 'أُرفقت أزرار بالأوقات؛ عندما يختار المريض أحدها استدع propose_move (اترك when فارغًا).' });
      }
      const target = bStart + off.dir * off.mins * 60000;
      let best = all[0]; for (const t of all) if (Math.abs(t - target) < Math.abs(best - target)) best = t;
      const p = propose(new Date(best).toISOString());
      return done(Object.assign({ ok: true, awaiting_confirmation: true, exact: best === target, existing: describe(b), note_ar: (best === target ? '' : 'الوقت المطلوب بالضبط غير متاح؛ المقترح أقرب وقت متاح إليه. ') + AWAIT }, p));
    }
    if (r.pick && r.pick.found) {
      if (new Date(r.pick.s).getTime() === bStart) return fail('same_time', 'هذا هو وقت موعده الحالي نفسه.', { existing: describe(b) });
      const p = propose(r.pick.s);
      return done(Object.assign({ ok: true, awaiting_confirmation: true, existing: describe(b), note_ar: AWAIT }, p));
    }
    if (r.pick && Array.isArray(r.pick.nearest) && r.pick.nearest.length) {
      const items = r.pick.nearest.map((n) => n.s).filter((s) => new Date(s).getTime() !== bStart);
      state.focus = { type: b.type, tz, date: r.pick.nearest[0].date };
      return done({ ok: true, found: false, existing: describe(b), nearest: items.map((s) => slotOut(tz, s)), card: slotCard(b.type, tz, items, 'أقرب الأوقات المتاحة:'), note_ar: 'الوقت المطلوب غير متاح بالضبط. أُرفقت أزرار بأقرب الأوقات؛ عندما يختار المريض أحدها استدع propose_move (اترك when فارغًا).' });
    }
    const days = Array.isArray(r.days) ? r.days : [];
    if (days.length === 1 && days[0].slots.length) { state.focus = { type: b.type, tz, date: days[0].date }; const out = { ok: true, found: false, existing: describe(b), day: days[0].label_ar, summary: days[0].summary_ar, note_ar: 'اسأل المريض أي وقت من هذا اليوم يناسبه.' }; if (days[0].slots.length <= 10) out.card = slotCard(b.type, tz, days[0].slots.map((s) => s.s), days[0].label_ar + ':'); return done(out); }
    return fail('no_slots', 'لا مواعيد متاحة في اليوم المطلوب. اعرض يومًا آخر.', { existing: describe(b) });
  }

  // ---------------------------------------------------------------- propose_switch (clinic <-> remote: cancel + new booking, on commit)
  if (tool === 'propose_switch') {
    if (R.length === 0) return engine({ action: 'bookings' });
    const r0 = R[0] || {}; if (!r0.ok) return engineFail(r0);
    const up = upcoming(r0); rememberExisting(up);
    if (!up.length) return fail('no_booking', 'لا يوجد موعد قائم لتحويله. لحجز موعد جديد استدع find_slots مع النوع المطلوب.');
    const b = up[0]; const to = a.to === 'clinic' || a.to === 'remote' ? a.to : (b.type === 'remote' ? 'clinic' : 'remote');
    if (to === b.type) return fail('same_type', 'موعده الحالي هو أصلًا ' + TYPE_AR[b.type] + '.', { existing: describe(b) });
    if (new Date(b.start).getTime() < NOW.getTime() + 50 * 60000) return fail('too_close', 'الموعد قريب جدًا (أقل من ٤٥ دقيقة) ولا يمكن تحويله الآن من المحادثة. وجّه المريض للاتصال بالعيادة على ' + RECEPTION + '.', { existing: describe(b) });
    const n = names();
    if (n.missing.length) return fail('missing_details', 'لتحويل الموعد يُعاد حجزه بالنوع الجديد ويلزم لذلك: ' + n.missing.join('، ') + '. اطلبها من المريض ثم أعد استدعاء propose_switch.', { existing: describe(b) });
    let tz = 'Asia/Amman', zoneNote = '';
    if (to === 'remote') {
      if (R.length === 1) { const day = ymdIn(b.timezone || 'Asia/Amman', new Date(b.start)); return engine({ action: 'slots', type: 'remote', from: day, to: day, hint: S(a.hint), timezone: state.tz || '' }); }
      const r = R[1] || {};
      if (r.needs_hint) return done({ ok: false, error: 'needs_timezone', ask_patient_ar: r.question_ar, note_ar: 'اسأل المريض هذا السؤال كما هو، ثم أعد استدعاء propose_switch مع إجابته في hint.' });
      if (!r.ok) return engineFail(r);
      tz = r.timezone || 'Asia/Amman'; state.tz = tz; zoneNote = S(r.timezone_note_ar);
    }
    setPending({ kind: 'switch', uid: b.uid, from_type: b.type, type: to, s: new Date(b.start).toISOString(), tz, old_tz: b.timezone || 'Asia/Amman', first: n.first, last: n.last, gender: n.g, notes: n.notes });
    const o = slotOut(tz, b.start);
    return done({ ok: true, awaiting_confirmation: true, existing: describe(b), proposed: Object.assign({ type_ar: TYPE_AR[to] }, o), card: confirmCard('تحويل موعدك ' + o.day + ' الساعة ' + o.time + (zoneNote ? (NL + zoneNote) : '') + NL + 'من: ' + TYPE_AR[b.type] + NL + 'إلى: ' + TYPE_AR[to] + NL + 'هل تؤكد؟', 'نعم، حوّل الموعد', 'لا، أبقِه'), note_ar: AWAIT });
  }

  // ---------------------------------------------------------------- propose_cancel
  if (tool === 'propose_cancel') {
    if (R.length === 0) return engine({ action: 'bookings' });
    const r0 = R[0] || {}; if (!r0.ok) return engineFail(r0);
    const up = upcoming(r0); rememberExisting(up);
    if (!up.length) return fail('no_booking', 'لا يوجد موعد قائم لهذا الرقم.');
    const b = up[0], o = describe(b);
    setPending({ kind: 'cancel', uid: b.uid, type: b.type, s: new Date(b.start).toISOString(), tz: b.timezone || 'Asia/Amman' });
    return done({ ok: true, awaiting_confirmation: true, existing: o, card: confirmCard('إلغاء موعدك: ' + o.type_ar + NL + o.day + ' الساعة ' + o.time + NL + 'هل تؤكد الإلغاء؟', 'نعم، ألغِ الموعد', 'لا، أبقِه'), note_ar: AWAIT });
  }

  // ---------------------------------------------------------------- discard (the "no" tap on a confirm card)
  if (tool === 'discard') {
    state.pending = null;
    return done({ ok: true, done: 'discarded', message_ar: 'تمام، لم يتغيّر شيء. كيف أساعدك؟' });
  }

  // ---------------------------------------------------------------- commit — the only tool that changes anything in the calendar
  if (tool === 'commit') {
    const p = state.pending;
    if (!p) return fail('nothing_pending', 'لا يوجد إجراء بانتظار التأكيد. ابدأ من find_slots أو من أدوات propose.');
    if (R.length === 0) {
      if (NOW.getTime() - new Date(p.at).getTime() > 30 * 60000) { state.pending = null; return fail('expired', 'انتهت صلاحية طلب التأكيد (مرّ أكثر من ٣٠ دقيقة). أعد العرض على المريض من جديد.'); }
      if (!(btn === 'confirm:yes' || saidYes(ctx.user_text))) return fail('not_confirmed', 'المريض لم يؤكد بعد: لا يُنفَّذ شيء إلا بضغط زر التأكيد أو بكتابة نعم صريحة في رسالته الأخيرة. بطاقة التأكيد ما زالت عنده.');
      if (p.kind === 'book') return engine({ action: 'book', trusted: 'yes', type: p.type, start_iso: p.s, timezone: p.tz, first_name: p.first, last_name: p.last, gender: p.gender, notes: S(p.notes) });
      if (p.kind === 'reschedule') return engine({ action: 'reschedule', uid: p.uid, type: p.type, start_iso: p.s, timezone: p.tz });
      if (p.kind === 'cancel' || p.kind === 'switch') return engine({ action: 'cancel', uid: p.uid, type: p.kind === 'switch' ? p.from_type : p.type });
      state.pending = null; return fail('unknown_pending', 'إجراء غير معروف.');
    }
    const o = slotOut(p.tz, p.s); const r = R[0] || {};
    const TAIL = ' لتغيير الموعد أو إلغائه اكتب لي هنا أو استخدم ' + BOOKINGS_URL;
    if (p.kind === 'book') {
      state.pending = null;
      if (!r.ok) return engineFail(r);
      state.focus = null; state.existing = [{ uid: r.uid, start: p.s, type: p.type, timezone: p.tz }];
      return done({ ok: true, done: 'booked', uid: r.uid, message_ar: 'تم تثبيت الموعد: ' + TYPE_AR[p.type] + '، ' + o.day + ' الساعة ' + o.time + '، باسم ' + p.first + ' ' + p.last + '. ستصلك رسالة تأكيد على واتساب خلال لحظات.' + TAIL });
    }
    if (p.kind === 'reschedule') {
      state.pending = null;
      if (!r.ok) return engineFail(r);
      state.focus = null; state.existing = [{ uid: r.uid || p.uid, start: p.s, type: p.type, timezone: p.tz }];
      return done({ ok: true, done: 'rescheduled', uid: r.uid || p.uid, message_ar: 'تم نقل موعدك إلى ' + o.day + ' الساعة ' + o.time + ' (' + TYPE_AR[p.type] + '). ستصلك رسالة تأكيد على واتساب.' + TAIL });
    }
    if (p.kind === 'cancel') {
      state.pending = null;
      if (!r.ok) return engineFail(r);
      state.existing = []; state.focus = null;
      return done({ ok: true, done: 'cancelled', message_ar: 'تم إلغاء موعدك. إن أردت موعدًا آخر فأخبرني.' });
    }
    if (p.kind === 'switch') {
      if (!r.ok) { state.pending = null; return engineFail(r); }
      if (R.length === 1) return engine({ action: 'book', trusted: 'yes', type: p.type, start_iso: p.s, timezone: p.tz, first_name: p.first, last_name: p.last, gender: p.gender, notes: S(p.notes) });
      const r2 = R[1] || {};
      if (r2.ok) { state.pending = null; state.focus = null; state.existing = [{ uid: r2.uid, start: p.s, type: p.type, timezone: p.tz }]; return done({ ok: true, done: 'switched', uid: r2.uid, message_ar: 'تم تحويل موعدك إلى ' + TYPE_AR[p.type] + ': ' + o.day + ' الساعة ' + o.time + '. ستصلك رسالة تأكيد على واتساب.' + TAIL }); }
      if (R.length === 2) return engine({ action: 'book', trusted: 'yes', type: p.from_type, start_iso: p.s, timezone: p.old_tz, first_name: p.first, last_name: p.last, gender: p.gender, notes: S(p.notes) });
      const r3 = R[2] || {}; state.pending = null;
      if (r3.ok) { state.existing = [{ uid: r3.uid, start: p.s, type: p.from_type, timezone: p.old_tz }]; return fail('switch_failed_restored', 'تعذّر تحويل الموعد إلى ' + TYPE_AR[p.type] + '، وأُعيد موعدك الأصلي كما كان (' + TYPE_AR[p.from_type] + '، ' + o.day + ' الساعة ' + o.time + ').'); }
      state.existing = [];
      return fail('switch_failed_lost', 'تعذّر تحويل الموعد وتعذّرت إعادة الموعد الأصلي، فالموعد الآن ملغى. يرجى حجز موعد جديد من ' + BOOKINGS_URL + ' أو الاتصال بالعيادة على ' + RECEPTION + '. نعتذر عن ذلك.', { alert: true });
    }
    state.pending = null; return fail('unknown_pending', 'إجراء غير معروف.');
  }

  // ---------------------------------------------------------------- send_choices — a card the model composes (never a confirm card)
  if (tool === 'send_choices') {
    const opts = S(a.options).split(NL).join('|').split('|').map((x) => S(x)).filter(Boolean).slice(0, 10);
    const body = S(a.body);
    if (!body || opts.length < 2) return fail('bad_choices', 'يلزم نص الرسالة (body) وخياران على الأقل في options مفصولة بالرمز |.');
    const card = opts.length <= 3 ? buttons(body, opts.map((t, i) => ['opt:' + (i + 1), t]), true) : Object.assign(list(body, opts.map((t, i) => ({ id: 'opt:' + (i + 1), title: t })), 'اختر'), { fixed: true });
    return done({ ok: true, card, note_ar: 'أُرفقت البطاقة بهذا النص؛ لا تكرر الخيارات في ردّك.' });
  }

  return fail('unknown_tool', 'أداة غير معروفة: ' + tool);
}
