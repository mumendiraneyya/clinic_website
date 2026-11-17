#!/usr/bin/env python3
"""Generate context/whatsapp-ai-conversation.sdk.js (the n8n Workflow SDK source of
Dads Clinic-WhatsApp AI Conversation) from the pieces below.

Why a generator: the booking dialogue is a deterministic state machine (`SM`) that must run
in three Code nodes — before the first tool call, between the first and second, and when
composing the reply — and the SDK validator forbids real code (string concatenation, .map)
in node config, so the function is pasted into each node by this script. Edit SM here, run
`python3 scripts/build-conversation-sdk.py`, then validate / update / publish with
scripts/n8n-mcp.py (see context/whatsapp-ai-conversation.md § Deploying).

Rules for jsCode strings: they land inside JS template literals, so regex escapes are
written doubled (\\d) and newlines never as \\n escapes (use NL = String.fromCharCode(10)).
"""
import os, re

HERE = os.path.dirname(os.path.abspath(__file__))
OUT = os.path.join(HERE, '..', 'context', 'whatsapp-ai-conversation.sdk.js')

# ----------------------------------------------------------------------------------------
# The state machine. Runs with: ctx {phone, name, text, button, isFirst}, state (object or
# null), ai (the model's extraction or null), results {slots, bookings, book, manage}.
# Returns { tool: {...}|null, out: {...}|null }. Pure: no $ access inside.
# ----------------------------------------------------------------------------------------
SM = r"""
function SM(ctx, state0, ai0, results) {
  const NL = String.fromCharCode(10);
  const LINK = 'https://abuobaydatajjarrah.com/bookings/';
  const PHONE_CLINIC = '0798872899';
  const PHONE_DOCTOR = '0799133299';
  const INTRO = 'أنا المساعد الآلي لعيادة الدكتور مؤمن ديرانية.';
  const st = Object.assign({ st: 'idle', type: null, slot: null, first_name: null, last_name: null, gender: null, existing: null, known_existing: false, change: false, no_progress: 0, tool_errors: 0, fallover_sent: false, days_from: null, hint_pending: false }, state0 || {});
  const ai = Object.assign({ intent: 'other', mood: 'neutral', type: null, when_text: null, first_name: null, last_name: null, gender: null, answer: null, reply: '' }, ai0 || {});
  const btn = ctx.button || '';
  const text = String(ctx.text || '');
  const normAr = (s) => String(s || '').replace(/[ً-ْـ]/g, '').replace(/[أإآ]/g, 'ا').replace(/ى/g, 'ي').toLowerCase();
  const tN = normAr(text);
  const used = [];
  const T = (body) => ({ messaging_product: 'whatsapp', to: ctx.phone, type: 'text', text: { preview_url: false, body } });
  const B = (body, buttons) => ({ messaging_product: 'whatsapp', to: ctx.phone, type: 'interactive', interactive: { type: 'button', body: { text: body }, action: { buttons: buttons.slice(0, 3).map((b) => ({ type: 'reply', reply: { id: b[0], title: String(b[1]).slice(0, 20) } })) } } });
  const L = (body, rows, buttonLabel, header) => { const label = String(buttonLabel || 'اختر').slice(0, 20); const listed = rows.slice(0, 10).map((r) => r.title).join('، '); const full = body + NL + listed + NL + 'اضغط «' + label + '» ثم اختر.'; const o = { messaging_product: 'whatsapp', to: ctx.phone, type: 'interactive', interactive: { type: 'list', body: { text: full.slice(0, 1000) }, action: { button: label, sections: [{ title: 'الخيارات', rows: rows.slice(0, 10).map((r) => { const row = { id: String(r.id).slice(0, 200), title: String(r.title).slice(0, 24) }; if (r.desc) row.description = String(r.desc).slice(0, 72); return row; }) }] } } }; if (header) o.interactive.header = { type: 'text', text: String(header).slice(0, 60) }; return o; };
  const CTA = (body, display, url) => ({ messaging_product: 'whatsapp', to: ctx.phone, type: 'interactive', interactive: { type: 'cta_url', body: { text: body }, action: { name: 'cta_url', parameters: { display_text: String(display).slice(0, 20), url } } } });
  const describe = (p) => { if (!p) return ''; if (p.type === 'text') return p.text.body; const i = p.interactive || {}; let s = (i.body && i.body.text) || ''; if (i.type === 'button') s += ' [' + i.action.buttons.map((b) => b.reply.title).join(' | ') + ']'; if (i.type === 'list') s += ' [قائمة: ' + i.action.sections[0].rows.map((r) => r.title).join(' | ') + ']'; if (i.type === 'cta_url') s += ' [' + i.action.parameters.display_text + ']'; return s; };
  const typeAr = (t) => (t === 'remote' ? 'استشارة عن بُعد بالفيديو' : 'موعد في العيادة');
  const intro = (s) => (ctx.isFirst ? INTRO + ' ' : '') + s;
  const LINK_LINE = 'أو بنفسك من صفحة الحجز: ' + LINK;
  const withLink = (p) => { try { if (p.type === 'text') { if (p.text.body.indexOf(LINK) === -1) p.text.body += NL + NL + LINK_LINE; } else if (p.interactive && p.interactive.type !== 'cta_url' && p.interactive.body && p.interactive.body.text.indexOf(LINK) === -1) { p.interactive.body.text += NL + NL + LINK_LINE; } } catch (e) {} return p; };
  const done = (payload, patch, meta) => { Object.assign(st, patch || {}); st.updated = new Date().toISOString(); const it = (meta && meta.intent) || 'booking'; if (it === 'booking') withLink(payload); return { tool: null, out: Object.assign({ payload, reply_text: describe(payload), new_state: st, intent: it, mood: ai.mood || 'neutral', tools_used: used.join(' | ') || 'لا شيء' }, meta || {}) }; };
  const need = (tool) => { used.push(tool.action + (tool.pick ? ' pick=' + tool.pick : '') + (tool.hint ? ' hint=' + tool.hint : '') + (tool.from ? ' from=' + tool.from : '')); return { tool: Object.assign({ phone: ctx.phone, type: st.type || 'clinic', from: '', to: '', hint: '', pick: '', timezone: '', start_iso: '', first_name: '', last_name: '', gender: '', notes: '', trusted: 'yes', uid: '' }, tool), out: null }; };
  const R = results || {};
  const progress = () => { st.no_progress = 0; };
  const stall = () => { st.no_progress = (st.no_progress || 0) + 1; };
  const fallover = (why) => done(CTA('يبدو أن الحجز هنا لا يمشي كما ينبغي، ونعتذر عن ذلك. تستطيع الحجز بنفسك في دقيقة من صفحة الحجز، أو الاتصال بالعيادة على ' + PHONE_CLINIC + ' ونحجز لك.', 'افتح صفحة الحجز', LINK), { fallover_sent: true, st: 'fallover', fallover_why: why, no_progress: 0 }, { intent: 'booking' });
  const dayLabel = (d) => d.label_ar;

  let intent = ai.intent || 'other';
  if (btn) intent = 'booking';
  const expecting = ['details_name', 'details_gender', 'confirm', 'type', 'day', 'time', 'alt', 'existing', 'cancel_confirm', 'hint'].includes(st.st);
  const looksLikeQuestion = /[؟?]/.test(text) || /^(شو|ما|ماهو|ما هو|كم|قديش|وين|متى|ليش|لماذا|هل|كيف|how|what|where|when)\b/.test(tN) || tN.split(/\s+/).length > 7;
  if (expecting && (intent === 'other' || intent === 'info') && !looksLikeQuestion) intent = 'booking';
  let qAnswer = '';
  let qIsTz = false;
  if (looksLikeQuestion && !btn) {
    if (/توقيت|time ?zone|اي وقت|بأي وقت|باي وقت|وقت الاردن|وقت الأردن|توقيتكم|توقيتك/.test(tN)) { qIsTz = true; qAnswer = 'tz'; }
    else if (ai.reply) qAnswer = String(ai.reply).trim();
  }
  const tzAnswer = (S) => (st.type === 'remote' ? (((S && S.timezone_note_ar) || st.tz_note || 'الأوقات بتوقيتك المحلي') + '.') : 'الأوقات بتوقيت الأردن (العيادة في عمّان).');
  const card = (prefix) => { const body = (prefix ? prefix + NL + NL : '') + (st.change ? 'تغيير موعدك إلى: ' : 'الموعد: ') + typeAr(st.type) + NL + st.slot.label_ar + ' الساعة ' + st.slot.t + NL + 'باسم ' + (st.first_name || '') + ' ' + (st.last_name || '') + NL + 'هل تؤكد؟'; return B(body, [['yes', 'نعم، ثبّت الموعد'], ['other', 'وقت آخر'], ['cancelflow', 'إلغاء']]); };
  if (btn === 'g:m') { st.gender = 'ذكر'; } else if (btn === 'g:f') { st.gender = 'أنثى'; }
  if (!btn && (intent === 'mybooking' || ((intent === 'info' || intent === 'other' || intent === 'booking') && /(عندي|لدي|لديّ|في عندي|فيه عندي|معي)\s*(موعد|حجز)|موعدي|حجزي|متي موعد|متى موعد|شو موعد|وقت موعد|اي ساعه موعد|مواعيدي|حجوزاتي|(وين|اين|أين|كيف).*(شوف|اشوف|أشوف|اري|أرى|اطلع|أطلع|اعرف|أعرف|الاقي|ألاقي).*(موعد|مواعيد|حجز)/.test(tN) && !ai.when_text && !/بدي|اريد|أريد|احجز|أحجز|حجزلي|احجزلي|ابغى|ابغي/.test(tN)))) intent = 'mybooking';
  if (intent === 'booking' && /الغ|ألغ|الغي|إلغاء|كنسل|cancel/.test(tN) && st.existing && !btn && st.st !== 'confirm') intent = 'cancel';
  if (intent === 'booking' && /غير|غيّر|بدل|بدّل|اجل|أجّل|ارجئ|change|reschedule|move/.test(tN) && st.existing && !btn && st.st !== 'confirm' && st.st !== 'time' && st.st !== 'alt') intent = 'change';

  if (!btn && /^(الي اللقاء|إلى اللقاء|الى اللقاء|مع السلامه|مع السلامة|باي|bye|يعطيك العافيه|يعطيك العافية|شكرا وبس|خلص شكرا)\\b/.test(tN) && st.st === 'idle') intent = 'reset';
  if (intent === 'reset') return done(T('تم مسح محادثتنا السابقة بنجاح. يسعدنا خدمتك في أي وقت — ابدأ متى شئت بمحادثة جديدة. دمت بخير!'), { st: 'idle', slot: null, change: false, no_progress: 0, type: null }, { intent: 'reset', reset: true });
  if (intent === 'medical') return done(T(intro('سؤالك وصل إلى الدكتور مؤمن وسيُجيبك عليه بنفسه، ويمكنك الاتصال به مباشرة على ' + PHONE_DOCTOR + '. وإن أحببت أحجز لك موعدًا للاستشارة في العيادة أو عن بُعد.')), {}, { intent: 'medical' });
  if (intent === 'administrative') return done(T(ai.reply || intro('للمواضيع الإدارية (الفواتير والتقارير والتأمين) يرجى التواصل مع موظفة الاستقبال على ' + PHONE_CLINIC + '.')), {}, { intent: 'administrative' });
  if (intent === 'info' || intent === 'other') {
    const inFlow = ['type', 'day', 'time', 'alt', 'hint', 'details_name', 'details_gender', 'confirm'].includes(st.st);
    if (inFlow && looksLikeQuestion) {
      let answer = ai.reply || '';
      if (/توقيت|time ?zone|اي وقت|بأي وقت|باي وقت|وقت الاردن|وقت الأردن|توقيتكم/.test(tN)) answer = st.type === 'remote' ? ((st.tz_note || 'الأوقات بتوقيتك المحلي') + '. ') : 'الأوقات بتوقيت الأردن (العيادة في عمّان). ';
      if (st.st === 'confirm' && st.slot) { return done(B(answer + NL + 'الموعد: ' + typeAr(st.type) + NL + st.slot.label_ar + ' الساعة ' + st.slot.t + NL + 'باسم ' + (st.first_name || '') + ' ' + (st.last_name || '') + NL + 'هل تؤكد؟', [['yes', 'نعم، ثبّت الموعد'], ['other', 'وقت آخر'], ['cancelflow', 'إلغاء']]), {}, { intent: 'info' }); }
      return done(T((answer || 'لم أفهم سؤالك تمامًا.') + NL + 'ولنكمل الحجز: اكتب اليوم والوقت الذي يناسبك أو اختر من القائمة أعلاه.'), {}, { intent: 'info' });
    }
    return done(T(ai.reply || intro('كيف يمكنني مساعدتك؟ أستطيع الإجابة عن أسئلتك حول العيادة والعمليات، وحجز موعد لك هنا مباشرة.')), {}, { intent: 'info' });
  }

  // ---------------- booking / change / cancel ----------------
  if (ai.mood === 'frustrated' && !st.fallover_sent && st.st !== 'idle') return fallover('mood');
  if (st.st === 'fallover' && !btn && !ai.when_text && ai.answer !== 'yes') return done(T('للحجز بسرعة استخدم صفحة الحجز: ' + LINK + ' أو اتصل بالعيادة على ' + PHONE_CLINIC + '. وإن أردت المتابعة هنا اكتب اليوم والوقت الذي يناسبك.'), {}, { intent: 'booking' });
  if (btn === 'cancelflow') return done(T('تمام، لم نحجز شيئًا. إن أردت الحجز لاحقًا اكتب لي اليوم والوقت الذي يناسبك.'), { st: 'idle', slot: null, change: false, no_progress: 0, type: null, half: null }, { intent: 'booking' });
  if (btn === 'keep') return done(T('تمام، موعدك يبقى كما هو: ' + (st.existing ? st.existing.type_ar + ' ' + st.existing.when_ar : '') + '.'), { st: 'idle', slot: null, change: false, no_progress: 0, type: null, half: null }, { intent: 'booking' });

  if (btn === 'alts' && st.alts && st.alts.length) { const rows = st.alts.map((n) => ({ id: 'alt:' + (st.type || 'clinic') + ':' + n.s, title: n.t, desc: n.label_ar })); rows.push({ id: 'more_days', title: 'يوم آخر', desc: 'أعرض لك أيامًا أخرى' }); return done(L('الأوقات القريبة المتاحة:', rows, 'اختر وقتًا'), { st: 'alt' }, { intent: 'booking' }); }
  if ((btn === 'take' || (st.st === 'alt' && !btn && ai.answer === 'yes' && !ai.when_text)) && st.proposal && st.proposal.s) {
    st.slot = { s: st.proposal.s, t: st.proposal.t, label_ar: st.proposal.label_ar, date: st.proposal.date }; st.proposal = null; progress();
    if (!st.first_name || !st.last_name) return done(T('تمام: ' + st.slot.label_ar + ' الساعة ' + st.slot.t + '. ما اسمك الأول واسم عائلتك؟'), { st: 'details_name' }, { intent: 'booking' });
    if (!st.gender) return done(B('تمام: ' + st.slot.label_ar + ' الساعة ' + st.slot.t + '. للتسجيل فقط:', [['g:m', 'ذكر'], ['g:f', 'أنثى']]), { st: 'details_gender' }, { intent: 'booking' });
    return done(card(''), { st: 'confirm' }, { intent: 'booking' });
  }
  // existing booking knowledge, once per flow (always fresh for a direct question about it)
  if (!st.known_existing || intent === 'mybooking') {
    if (!R.bookings) return need({ action: 'bookings' });
    if (R.bookings.ok) { const b = (R.bookings.bookings || [])[0]; st.existing = b ? { uid: b.uid, when_ar: b.when_ar, type: b.type, type_ar: b.type_ar, start: b.start } : null; } else { st.tool_errors = (st.tool_errors || 0) + 1; }
    st.known_existing = true;
  }
  if (intent === 'mybooking') {
    if (st.existing) return done(B('موعدك القائم: ' + st.existing.type_ar + ' ' + st.existing.when_ar + '.', [['chg', 'تغيير الموعد'], ['cxl', 'إلغاء الموعد'], ['keep', 'إبقاؤه']]), { st: 'existing' }, { intent: 'booking' });
    return done(B(intro('لا يوجد لديك موعد قائم. هل تريد حجز موعد؟'), [['type:clinic', 'في العيادة'], ['type:remote', 'عن بُعد (فيديو)']]), { st: 'type', type: null }, { intent: 'booking' });
  }

  // cancel flow
  if (intent === 'cancel' || btn === 'cxl' || btn === 'yes_cancel') {
    if (!st.existing) return done(T('لا يوجد لديك موعد قائم لإلغائه. إن أردت الحجز اكتب لي اليوم والوقت الذي يناسبك.'), { st: 'idle' }, { intent: 'booking' });
    if (btn === 'yes_cancel' || (st.st === 'cancel_confirm' && ai.answer === 'yes')) {
      if (!R.manage) return need({ action: 'cancel', uid: st.existing.uid });
      if (R.manage.ok) { progress(); return done(T('تم إلغاء موعدك (' + st.existing.type_ar + ' ' + st.existing.when_ar + '). إن أردت موعدًا جديدًا اكتب لي اليوم والوقت الذي يناسبك.'), { st: 'idle', existing: null, slot: null, change: false, type: null, half: null }, { intent: 'booking' }); }
      st.tool_errors = (st.tool_errors || 0) + 1;
      return done(T('تعذّر إلغاء الموعد الآن. يمكنك إلغاؤه من صفحة الحجز: ' + LINK + ' أو بالاتصال بالعيادة على ' + PHONE_CLINIC + '.'), { st: 'idle' }, { intent: 'booking' });
    }
    return done(B('هل تريد إلغاء موعدك: ' + st.existing.type_ar + ' ' + st.existing.when_ar + '؟', [['yes_cancel', 'نعم، ألغِ الموعد'], ['keep', 'لا، أبقِه']]), { st: 'cancel_confirm' }, { intent: 'booking' });
  }

  // an existing booking and a new booking/change request → offer the three ways, unless already changing
  if (st.existing && !st.change && (intent === 'booking' || intent === 'change') && ['idle', 'existing', 'fallover'].includes(st.st) && !(btn === 'chg') && !/اضافي|إضافي|ثاني|تاني|اخر موعد|آخر موعد|موعد جديد|كمان موعد/.test(tN)) {
    if (intent === 'change') { st.change = true; st.type = st.existing.type; }
    else return done(B('لديك موعد قائم: ' + st.existing.type_ar + ' ' + st.existing.when_ar + '. ماذا تريد؟', [['chg', 'تغيير الموعد'], ['cxl', 'إلغاء الموعد'], ['keep', 'إبقاؤه']]), { st: 'existing' }, { intent: 'booking' });
  }
  if (btn === 'chg') { st.change = true; st.type = st.existing ? st.existing.type : (st.type || 'clinic'); progress(); }

  // type (a button id that carries the type sets it first)
  { const parts = btn.split(':'); if (['slot', 'alt', 'day', 'half'].includes(parts[0]) && (parts[1] === 'clinic' || parts[1] === 'remote')) st.type = parts[1]; }
  if (btn === 'type:clinic') { st.type = 'clinic'; progress(); }
  if (btn === 'type:remote') { st.type = 'remote'; progress(); }
  if (!st.type && ai.type && (ai.type === 'clinic' || ai.type === 'remote')) st.type = ai.type;
  if (!st.type && /بعد|بُعد|فيديو|اونلاين|أونلاين|انلاين|zoom|زوم|online|video|remote/.test(tN)) st.type = 'remote';
  if (!st.type && /بالعياده|بالعيادة|في العياده|في العيادة|عندكم|حضوري|clinic/.test(tN)) st.type = 'clinic';
  if (!st.type) { stall(); if (st.no_progress >= 3) return fallover('no_type'); return done(B(intro('أهلًا بك. هل تريد الموعد في العيادة أم استشارة عن بُعد بالفيديو؟'), [['type:clinic', 'في العيادة'], ['type:remote', 'عن بُعد (فيديو)']]), { st: 'type' }, { intent: 'booking' }); }

  // a side question while a slot awaits confirmation: answer it, show the card again
  if (st.st === 'confirm' && st.slot && qAnswer && !btn && ai.answer !== 'yes' && ai.answer !== 'no') return done(card(qIsTz ? tzAnswer(null) : qAnswer), {}, { intent: 'info' });
  if (['day', 'time', 'alt', 'details_name', 'details_gender', 'type'].includes(st.st) && qAnswer && !btn && !ai.when_text && !ai.first_name && !ai.gender) return done(T((qIsTz ? tzAnswer(null) : qAnswer) + NL + NL + 'ولنكمل الحجز: ' + (st.st === 'details_name' ? 'ما اسمك الأول واسم عائلتك؟' : (st.st === 'details_gender' ? 'ذكر أم أنثى؟' : (st.st === 'type' ? 'في العيادة أم عن بُعد؟' : 'اكتب اليوم والوقت الذي يناسبك أو اختر من القائمة أعلاه.')))), {}, { intent: 'info' });
  // what the patient points at
  let pick = '', from = '', to = '', hint = '';
  if (btn.indexOf('slot:') === 0 || btn.indexOf('alt:') === 0) { const parts = btn.split(':'); if (parts[1] === 'clinic' || parts[1] === 'remote') { st.type = parts[1]; pick = parts.slice(2).join(':'); } else pick = parts.slice(1).join(':'); }
  else if (btn.indexOf('day:') === 0) { const parts = btn.split(':'); if (parts[1] === 'clinic' || parts[1] === 'remote') { st.type = parts[1]; from = parts[2]; } else from = parts[1]; to = from; }
  else if (btn.indexOf('half:') === 0) { const parts = btn.split(':'); if (parts[1] === 'clinic' || parts[1] === 'remote') { st.type = parts[1]; from = parts[2]; st.half = parts[3]; } else { from = parts[1]; st.half = parts[2]; } to = from; }
  else if (btn === 'more_days') { from = st.days_from ? st.days_from : 'next_week'; if (st.days_from) { const d = new Date(st.days_from + 'T00:00:00Z'); d.setUTCDate(d.getUTCDate() + 7); from = d.toISOString().slice(0, 10); } }
  else if (btn === 'other') { st.slot = null; st.half = null; }
  else if (st.st === 'hint' && !btn) { hint = text; }
  else if (ai.when_text) pick = ai.when_text;
  else if (/^\s*(بكره|بكرة|غدا|غدًا|اليوم|السبت|الاحد|الأحد|الاثنين|الإثنين|الثلاثاء|الاربعاء|الأربعاء|الخميس|الجمعه|الجمعة)/.test(tN) || /الساعه|الساعة|صباح|ظهر|عصر|مساء|\d/.test(tN)) pick = text;

  // confirm step
  if (st.st === 'confirm' && (btn === 'yes' || (ai.answer === 'yes' && !pick) || /^(نعم|اي|ايوه|ايوا|اه|اكيد|تمام|موافق|اوك|ok|yes|صح|ماشي|اكد|أكد|أؤكد|اؤكد|ثبت|ثبّت|خلص|احجز)/.test(tN)) && st.slot) {
    if (st.change && st.existing) {
      if (!R.manage) return need({ action: 'reschedule', uid: st.existing.uid, start_iso: st.slot.s });
      if (R.manage.ok) { progress(); return done(T('تم تغيير موعدك إلى ' + st.slot.label_ar + ' الساعة ' + st.slot.t + ' (' + typeAr(st.type) + '). ستصلك رسالة تأكيد على واتساب خلال لحظات.'), { st: 'idle', change: false, slot: null, type: null, half: null, existing: Object.assign({}, st.existing, { when_ar: st.slot.label_ar + ' الساعة ' + st.slot.t, start: st.slot.s, uid: R.manage.uid || st.existing.uid }) }, { intent: 'booking', booked: true }); }
      st.tool_errors = (st.tool_errors || 0) + 1;
      return done(T('تعذّر تغيير الموعد الآن. يمكنك تغييره من صفحة الحجز: ' + LINK + ' أو بالاتصال بالعيادة على ' + PHONE_CLINIC + '.'), { st: 'idle', change: false }, { intent: 'booking' });
    }
    if (!R.book) return need({ action: 'book', start_iso: st.slot.s, first_name: st.first_name, last_name: st.last_name, gender: st.gender, notes: st.notes || '' });
    if (R.book.ok) { progress(); return done(T('تم تثبيت الموعد: ' + typeAr(st.type) + '، ' + st.slot.label_ar + ' الساعة ' + st.slot.t + '، باسم ' + st.first_name + ' ' + st.last_name + '. ستصلك رسالة تأكيد على واتساب خلال لحظات. لتغيير الموعد أو إلغائه اكتب لي هنا أو استخدم ' + LINK), { st: 'idle', slot: null, type: null, half: null, existing: { uid: R.book.uid, when_ar: st.slot.label_ar + ' الساعة ' + st.slot.t, type: st.type, type_ar: typeAr(st.type), start: st.slot.s } }, { intent: 'booking', booked: true }); }
    st.tool_errors = (st.tool_errors || 0) + 1;
    if (R.book.error === 'existing_booking') return done(B('لديك موعد قائم بالفعل: ' + (R.book.existing ? R.book.existing.type_ar + ' ' + R.book.existing.when_ar : '') + '. ماذا تريد؟', [['chg', 'تغيير الموعد'], ['cxl', 'إلغاء الموعد'], ['keep', 'إبقاؤه']]), { st: 'existing', existing: R.book.existing ? { uid: R.book.existing.uid, when_ar: R.book.existing.when_ar, type_ar: R.book.existing.type_ar, type: st.type } : st.existing, slot: null }, { intent: 'booking' });
    if (R.book.error === 'slot_unavailable') { st.slot = null; pick = ''; from = ''; to = ''; return done(T('للأسف هذا الموعد حُجز للتو. اكتب لي يومًا ووقتًا آخر، أو اختر من القائمة التالية.'), { st: 'day', slot: null }, { intent: 'booking' }); }
    if (st.tool_errors >= 2) return fallover('book_failed');
    return done(T('تعذّر إتمام الحجز الآن. يمكنك الحجز من صفحة الحجز: ' + LINK + ' أو بالاتصال بالعيادة على ' + PHONE_CLINIC + '.'), { st: 'idle' }, { intent: 'booking' });
  }
  if (st.st === 'confirm' && (ai.answer === 'no' || /^(لا|لأ|مو|مش|ما بدي|لا شكرا)/.test(tN)) && !pick) { st.slot = null; return done(T('تمام. اكتب لي يومًا ووقتًا آخر يناسبك، أو اختر من القائمة.'), { st: 'day' }, { intent: 'booking' }); }

  // details (name, gender) when a slot is chosen
  if (st.slot && !pick && !from) {
    if (st.st === 'details_name') {
      let fn = ai.first_name, ln = ai.last_name;
      if (!fn) { const words = text.replace(/[^\p{L}\s]/gu, ' ').replace(/\s+/g, ' ').trim().replace(/^(اسمي|انا|أنا|اسمى|الاسم)\s+/i, '').split(' ').filter(Boolean); if (words.length >= 2 && words.length <= 4) { fn = words[0]; ln = words.slice(1).join(' '); } else if (words.length === 1) { fn = words[0]; } }
      if (fn) st.first_name = fn; if (ln) st.last_name = ln;
    }
    if (st.st === 'details_gender') {
      if (btn === 'g:m') st.gender = 'ذكر'; else if (btn === 'g:f') st.gender = 'أنثى';
      else if (ai.gender === 'ذكر' || ai.gender === 'أنثى') st.gender = ai.gender;
      else if (/انثي|انثى|أنثى|بنت|مرا|سيده|سيدة|female|woman/.test(tN)) st.gender = 'أنثى';
      else if (/ذكر|رجال|رجل|شب|زلمه|زلمة|male|man/.test(tN)) st.gender = 'ذكر';
    }
    if (ai.first_name && !st.first_name) st.first_name = ai.first_name;
    if (ai.last_name && !st.last_name) st.last_name = ai.last_name;
    if (ai.gender && !st.gender && (ai.gender === 'ذكر' || ai.gender === 'أنثى')) st.gender = ai.gender;
    if (!st.first_name || !st.last_name) { if (st.st === 'details_name') stall(); else progress(); if (st.no_progress >= 3) return fallover('no_name'); return done(T(st.change ? 'ما اسمك الأول واسم عائلتك كما تريدهما في الحجز؟' : 'تمام. ما اسمك الأول واسم عائلتك؟'), { st: 'details_name' }, { intent: 'booking' }); }
    if (!st.gender) { if (st.st === 'details_gender') stall(); else progress(); if (st.no_progress >= 3) return fallover('no_gender'); return done(B('شكرًا ' + st.first_name + '. للتسجيل فقط:', [['g:m', 'ذكر'], ['g:f', 'أنثى']]), { st: 'details_gender' }, { intent: 'booking' }); }
    progress();
    const body = (st.change ? 'تغيير موعدك إلى: ' : 'الموعد: ') + typeAr(st.type) + NL + st.slot.label_ar + ' الساعة ' + st.slot.t + NL + 'باسم ' + st.first_name + ' ' + st.last_name + NL + 'هل تؤكد؟';
    return done(B(body, [['yes', 'نعم، ثبّت الموعد'], ['other', 'وقت آخر'], ['cancelflow', 'إلغاء']]), { st: 'confirm' }, { intent: 'booking' });
  }

  // slots: pick / day / list
  const toolArgs = { action: 'slots', type: st.type };
  if (pick) toolArgs.pick = pick;
  if (from) { toolArgs.from = from; toolArgs.to = to || from; }
  if (hint) toolArgs.hint = hint;
  if (!R.slots) return need(toolArgs);
  const S = R.slots;
  if (S.needs_hint) { stall(); if (st.no_progress >= 3) return fallover('no_hint'); return done(T(S.question_ar), { st: 'hint' }, { intent: 'booking' }); }
  if (!S.ok) { st.tool_errors = (st.tool_errors || 0) + 1; if (st.tool_errors >= 2) return fallover('slots_failed'); return done(T('تعذّر قراءة تقويم العيادة الآن. حاول بعد قليل، أو احجز من ' + LINK + '.'), {}, { intent: 'booking' }); }
  if (S.timezone) st.tz = S.timezone;
  if (S.timezone_note_ar) st.tz_note = S.timezone_note_ar;
  st.hint_pending = false;
  if (S.pick && S.pick.found) {
    st.slot = { s: S.pick.s, t: S.pick.t, label_ar: S.pick.label_ar, date: S.pick.date };
    progress();
    const pre = qAnswer ? (qIsTz ? tzAnswer(S) : qAnswer) + NL + NL : '';
    if (!st.first_name || !st.last_name) return done(T(pre + (S.timezone_note_ar && st.type === 'remote' && !qIsTz ? S.timezone_note_ar + '. ' : '') + 'الموعد متاح: ' + st.slot.label_ar + ' الساعة ' + st.slot.t + '. ما اسمك الأول واسم عائلتك؟'), { st: 'details_name' }, { intent: 'booking' });
    if (!st.gender) return done(B(pre + 'الموعد متاح: ' + st.slot.label_ar + ' الساعة ' + st.slot.t + '. للتسجيل فقط:', [['g:m', 'ذكر'], ['g:f', 'أنثى']]), { st: 'details_gender' }, { intent: 'booking' });
    return done(card(qAnswer ? (qIsTz ? tzAnswer(S) : qAnswer) : ''), { st: 'confirm' }, { intent: 'booking' });
  }
  if (S.pick && !S.pick.found) {
    const near = (S.pick.nearest || []).slice(0, 8);
    if (near.length) {
      progress();
      const n0 = near[0];
      const lead = S.pick.unparsed ? 'لم أفهم الوقت تمامًا. أقرب موعد متاح: ' : (S.pick.relative ? ('أقرب موعد لما طلبته (' + (S.pick.raw || '') + '): ') : 'الوقت الذي طلبته غير متاح. أقرب موعد متاح: ');
      return done(B(lead + n0.label_ar + ' الساعة ' + n0.t + NL + 'هل يناسبك؟', [['take', 'نعم، هذا الموعد'], ['alts', 'أوقات أخرى'], ['cancelflow', 'إلغاء']]), { st: 'alt', proposal: { s: n0.s, t: n0.t, label_ar: n0.label_ar, date: n0.date }, alts: near.map((n) => ({ s: n.s, t: n.t, label_ar: n.label_ar, date: n.date })) }, { intent: 'booking' });
    }
    stall(); if (st.no_progress >= 3) return fallover('no_alt');
  }
  const days = (S.days || []).filter((d) => d.slots && d.slots.length);
  if (!days.length) { stall(); if (st.no_progress >= 3) return fallover('no_days'); return done(B('لا توجد مواعيد متاحة في هذه الأيام.', [['more_days', 'أيام أخرى'], ['cancelflow', 'إلغاء']]), { st: 'day', days_from: S.range ? S.range.to : null }, { intent: 'booking' }); }
  const single = days.length === 1 && (from || (S.range && S.range.from === S.range.to));
  if (single) {
    const d = days[0];
    let slots = d.slots;
    if (st.half === 'am') slots = slots.filter((x) => x.h < 13); else if (st.half === 'pm') slots = slots.filter((x) => x.h >= 13);
    if (slots.length > 10 && !st.half) {
      const am = d.slots.filter((x) => x.h < 13), pm = d.slots.filter((x) => x.h >= 13);
      const rows = [];
      if (am.length) rows.push({ id: 'half:' + st.type + ':' + d.date + ':am', title: 'صباحًا', desc: 'من ' + am[0].t + ' إلى ' + am[am.length - 1].t });
      if (pm.length) rows.push({ id: 'half:' + st.type + ':' + d.date + ':pm', title: 'بعد الظهر', desc: 'من ' + pm[0].t + ' إلى ' + pm[pm.length - 1].t });
      rows.push({ id: 'more_days', title: 'يوم آخر', desc: 'أعرض لك أيامًا أخرى' });
      progress();
      return done(L(dayLabel(d) + ' — ' + (st.type === 'remote' && S.timezone_note_ar ? S.timezone_note_ar + '. ' : '') + 'أي فترة تناسبك؟', rows, 'اختر الفترة'), { st: 'time', days_from: d.date }, { intent: 'booking' });
    }
    const rows = slots.slice(0, 9).map((x) => ({ id: 'slot:' + st.type + ':' + x.s, title: x.t, desc: dayLabel(d) }));
    rows.push({ id: 'more_days', title: 'يوم آخر', desc: 'أعرض لك أيامًا أخرى' });
    progress();
    return done(L(dayLabel(d) + (st.type === 'remote' && S.timezone_note_ar ? ' — ' + S.timezone_note_ar : '') + '. اختر الوقت:', rows, 'اختر الوقت'), { st: 'time', half: null, days_from: d.date }, { intent: 'booking' });
  }
  const rows = days.slice(0, 9).map((d) => ({ id: 'day:' + st.type + ':' + d.date, title: dayLabel(d), desc: d.summary_ar || '' }));
  rows.push({ id: 'more_days', title: 'أيام أخرى', desc: 'الأسبوع التالي' });
  progress();
  const head = (st.change ? 'لتغيير موعدك، ' : '') + 'الأيام المتاحة (' + typeAr(st.type) + (st.type === 'remote' && S.timezone_note_ar ? '، ' + S.timezone_note_ar : '') + '). اختر يومًا أو اكتب اليوم والوقت الذي يناسبك:';
  return done(L(intro(head), rows, 'اختر اليوم'), { st: 'day', days_from: S.range ? S.range.from : null, half: null }, { intent: 'booking' });
}
"""

# The three Code nodes that run SM. Each gathers ctx/state/ai/results from the nodes that ran.
GATHER = r"""
const NL = String.fromCharCode(10);
const ctx = $('Claim & Assemble').first().json;
const bp = $('Build Prompt').first().json || {};
let state = null;
try { state = bp.state ? JSON.parse(bp.state) : null; } catch (e) { state = null; }
let ai = null;
try { if ($('Clinic AI Assistant').isExecuted) { const raw = $('Clinic AI Assistant').first().json.output; const s = String(raw == null ? '' : raw); const a = s.indexOf('{'); const b = s.lastIndexOf('}'); if (a !== -1 && b > a) ai = JSON.parse(s.slice(a, b + 1)); } } catch (e) { ai = null; }
const results = {};
function take(nodeName) { try { if ($(nodeName).isExecuted) { const r = $(nodeName).first().json; const action = $(nodeName).first().json._action || ''; return r; } } catch (e) {} return null; }
function absorb(nodeName, reqNode) {
  try {
    if (!$(nodeName).isExecuted) return;
    const r = $(nodeName).first().json || {};
    const req = $(reqNode).first().json || {};
    const action = (req.tool || {}).action || '';
    if (action === 'slots') results.slots = r; else if (action === 'bookings') results.bookings = r; else if (action === 'book') results.book = r; else if (action === 'cancel' || action === 'reschedule') results.manage = r;
  } catch (e) {}
}
absorb('Tool Call 1', 'Decide');
absorb('Tool Call 2', 'Decide 2');
"""

DECIDE_TAIL = r"""
const r = SM({ phone: ctx.phone, name: ctx.name, text: ctx.assembledText, button: ctx.button, isFirst: !!bp.isFirst }, state, ai, results);
if (r.tool) return [{ json: { phone: ctx.phone, need: 'yes', tool: r.tool } }];
return [{ json: { phone: ctx.phone, need: 'no', out: r.out } }];
"""

COMPOSE_TAIL = r"""
const r = SM({ phone: ctx.phone, name: ctx.name, text: ctx.assembledText, button: ctx.button, isFirst: !!bp.isFirst }, state, ai, results);
let out = r.out;
if (!out) { out = { payload: { messaging_product: 'whatsapp', to: ctx.phone, type: 'text', text: { preview_url: false, body: 'تعذّر إتمام الطلب الآن. يمكنك الحجز من https://abuobaydatajjarrah.com/bookings/ أو الاتصال بالعيادة على 0798872899.' } }, reply_text: 'تعذّر إتمام الطلب الآن.', new_state: state || { st: 'idle' }, intent: 'booking', mood: 'neutral', tools_used: 'incomplete' }; }
const trace = [];
try { if ($('Decide').first().json.need === 'yes') { const t = $('Decide').first().json.tool; trace.push(t.action + (t.pick ? ' pick=' + t.pick : '') + (t.from ? ' from=' + t.from : '') + (t.hint ? ' hint=' + t.hint : '')); } } catch (e) {}
try { if ($('Decide 2').isExecuted && $('Decide 2').first().json.need === 'yes') { const t = $('Decide 2').first().json.tool; trace.push(t.action + (t.pick ? ' pick=' + t.pick : '') + (t.from ? ' from=' + t.from : '')); } } catch (e) {}
for (const k of Object.keys(results)) { const v = results[k] || {}; trace.push(k + ' → ' + (v.ok === false ? ('✗ ' + (v.error || '')) : (v.needs_hint ? 'needs hint' : (v.pick ? ('pick ' + (v.pick.found ? 'found' : 'not found')) : 'ok')))); }
out.tools_used = (trace.join(NL) || 'لا شيء').replace(/[_*\[\]\x60]/g, ' ');
out.phone = ctx.phone;
out.state_summary = (out.new_state && out.new_state.st) || 'idle';
return [{ json: out }];
"""

TOOL_SCHEMA_FIELDS = ['action', 'phone', 'type', 'from', 'to', 'hint', 'pick', 'timezone', 'start_iso', 'first_name', 'last_name', 'gender', 'notes', 'trusted', 'uid']

def schema_literal(fields):
    return ',\n'.join("  { id: '%s', displayName: '%s', required: false, defaultMatch: false, display: true, canBeUsedToMatch: true, type: 'string', removed: false }" % (f, f) for f in fields)

def tool_mapping(src):
    return ',\n'.join("          %s: expr('{{ $json.tool.%s || \"\" }}')" % (f, f) for f in src)

def js_literal(code):
    """Embed JS source inside a backtick template literal: escape backticks, ${ and backslashes."""
    return code.replace('\\', '\\\\').replace('`', '\\`').replace('${', '\\${')

BUILD_PROMPT = r"""const NL = String.fromCharCode(10);
const ctx = $('Claim & Assemble').first().json;
const histRow = $('Load History').first().json || {};
const knowRow = $('Load Knowledge').first().json || {};
let history = [];
try { history = JSON.parse(histRow.history || '[]'); } catch (e) { history = []; }
if (!Array.isArray(history)) history = [];
let stateJson = '';
for (const m of history) { if (m && m.role === 'meta' && m.wamid === 'meta:state') stateJson = m.text || ''; }
let state = null; try { state = stateJson ? JSON.parse(stateJson) : null; } catch (e) { state = null; }
if (state && state.updated && (Date.now() - new Date(state.updated).getTime()) > 6 * 3600000 && state.st !== 'idle') { state.st = 'idle'; state.slot = null; state.change = false; state.known_existing = false; stateJson = JSON.stringify(state); }
const convo = history.filter(m => m && m.role !== 'meta');
const isFirst = convo.length === 0;
const nowAmman = new Date().toLocaleString('ar-JO', { timeZone: 'Asia/Amman', dateStyle: 'full', timeStyle: 'short' });
const getText = (m) => (m && m.text != null) ? m.text : ((m && m.content != null) ? m.content : '');
let turns = [];
for (const m of convo.slice(-16)) {
  const role = (m.role === 'assistant') ? 'assistant' : 'user';
  const t = getText(m);
  const last = turns[turns.length - 1];
  if (last && last.role === role) { last.text += NL + t; } else { turns.push({ role, text: t }); }
}
const historyText = turns.length ? turns.map(t => (t.role === 'assistant' ? 'المساعد: ' : 'المريض: ') + t.text).join(NL) : 'لا توجد محادثة سابقة.';
const knowledge = (knowRow && knowRow.content) ? knowRow.content : 'غير متوفر حاليًا.';
const stAr = { idle: 'لا يوجد حجز جارٍ', type: 'سألنا: في العيادة أم عن بُعد؟', day: 'عرضنا قائمة الأيام المتاحة وننتظر اختيار يوم أو وقت', time: 'عرضنا أوقات يوم معين وننتظر اختيار وقت', alt: 'الوقت المطلوب غير متاح وعرضنا أقرب الأوقات', hint: 'سألنا المريض عن توقيته المحلي (كم الساعة عنده أو بلده)', details_name: 'سألنا عن الاسم الأول واسم العائلة', details_gender: 'سألنا عن الجنس (ذكر/أنثى)', confirm: 'عرضنا موعدًا كاملًا وسألنا: هل تؤكد؟', existing: 'للمريض موعد قائم وسألناه: تغيير أم إلغاء أم إبقاء؟', cancel_confirm: 'سألنا: هل تريد إلغاء موعدك؟', fallover: 'أرسلنا له رابط صفحة الحجز بعد صعوبات' };
const stateLine = state ? ('حالة الحجز الآن: ' + (stAr[state.st] || state.st) + (state.slot ? ' — الموعد المختار: ' + state.slot.label_ar + ' ' + state.slot.t : '') + (state.existing ? ' — موعد قائم: ' + state.existing.when_ar : '')) : 'حالة الحجز الآن: لا يوجد حجز جارٍ';
const systemMessage = [
  'أنت وحدة فهم لرسائل مرضى عيادة الدكتور مؤمن ديرانية (أبو عبيدة الجرّاح) على واتساب. مهمتك قراءة رسالة المريض الأخيرة في سياق المحادثة وإخراج JSON يصف نيته وما فيها من معلومات. الحجز نفسه يديره برنامج آخر بالأزرار؛ أنت لا تحجز ولا تذكر مواعيد أو أوقات متاحة أبدًا.',
  '',
  'معلومات العيادة (للإجابة على أسئلة info فقط):',
  '- الطبيب: د. مؤمن مأمون ديرانية، استشاري الجراحة العامة والتنظيرية، FRCS Edinburgh، ثلاثة عقود خبرة؛ التقنيات: المنظار والليزر المتخصص؛ رسوم الكشف 25 دينارًا أردنيًا.',
  '- الموقع: مجمع عيادات النور التخصصية، الطابق الثاني، 13 شارع عبد الله بن جبير، عمّان. رقم العيادة (الاستقبال): 0798872899. رقم الطبيب: 0799133299. صفحة الحجز: https://abuobaydatajjarrah.com/bookings/',
  '- أيام وساعات العمل والمواعيد المتاحة لا تعرفها ولا تذكرها؛ إن سُئلت عنها فالنية booking.',
  '',
  'الوقت الحالي: ' + nowAmman + ' بتوقيت الأردن (للمعلومية).',
  stateLine,
  '',
  '## مرجع العمليات (للإجابة على أسئلة info عن العمليات والأسعار والتعافي):',
  knowledge,
  '',
  '## المحادثة السابقة مع هذا المريض:',
  historyText,
  '',
  '## التعليمات:',
  'أخرج JSON واحدًا فقط بهذه الحقول:',
  '- "intent": واحد من: "booking" (يريد حجزًا أو يسأل عن المواعيد المتاحة أو أيام العمل، أو يجيب على سؤال من أسئلة الحجز: يوم، وقت، اسم، جنس، نعم/لا، نوع الاستشارة)، "mybooking" (يسأل عن موعده هو: هل عندي موعد، متى موعدي، شو موعدي)، "change" (يريد تغيير موعد قائم)، "cancel" (يريد إلغاء موعد قائم)، "medical" (أي سؤال طبي أو حكم طبي أو هل تُجرى عملية معينة أو هل يعالج الدكتور حالة؛ وأي سؤال عن عملية غير موجودة في المرجع)، "administrative" (فواتير، تقارير، تأمين)، "reset" (يريد مسح المحادثة أو البدء من جديد، أو يختم المحادثة بوداع: إلى اللقاء، مع السلامة، باي)، "info" (سؤال عن معلومات العيادة أو عملية موجودة في المرجع أو سعرها، أو تحية ومحادثة عامة).',
  '- "mood": "frustrated" إذا كان المريض غاضبًا أو محبطًا أو يشتم أو يقول إنك لا تفهم، وإلا "neutral".',
  '- "type": "clinic" إذا قال إنه يريد الموعد في العيادة، "remote" إذا قال عن بُعد أو فيديو أو أونلاين، وإلا null. لا تستنتج remote من بلد المريض.',
  '- "when_text": كلام المريض عن اليوم أو الوقت الذي يريده كما كتبه حرفيًا (مثل: "بكرة الساعة اثنين ونص"، "الثلاثاء الصبح")، وإلا null. لا تحوّله ولا تصحّحه.',
  '- "first_name" و"last_name": إن ذكر اسمه في هذه الرسالة، وإلا null.',
  '- "gender": "ذكر" أو "أنثى" إن ذكره أو دلّ عليه (رجال، شب، بنت، سيدة…)، وإلا null.',
  '- "answer": "yes" إذا كانت الرسالة موافقة أو تأكيدًا على سؤالنا الأخير (نعم، اي، ايوه، اه، أكيد، تمام، موافق، أؤكد، خلص…)، "no" إذا كانت رفضًا، وإلا null.',
  '- "reply": نص الرد للمريض عندما تكون النية info أو administrative، وأيضًا عندما تتضمن رسالته سؤالًا جانبيًا في أثناء الحجز (عن التوقيت أو الموقع أو السعر أو مدة الموعد…) فاكتب جوابه القصير هنا مهما كانت النية؛ لا تذكر مواعيد متاحة ولا تؤكد حجزًا في reply: جملة إلى ثلاث جمل قصيرة، نص عادي بلا نجوم أو شرطات سفلية أو قوائم أو إيموجي، أرقام عربية هندية للأعداد والأسعار وأرقام الهاتف لاتينية (0799133299). للأسعار نطاق واحد مختصر. لا تتظاهر بأنك طبيب. في غير ذلك اجعل reply سلسلة فارغة.',
  (isFirst ? 'هذه أول رسالة في المحادثة: إن كانت النية info فابدأ reply بـ «أنا المساعد الآلي لعيادة الدكتور مؤمن ديرانية».' : ''),
  'لا تكتب شيئًا قبل الكائن أو بعده.',
].join(NL);
return [{ json: { phone: ctx.phone, name: ctx.name, text: ctx.assembledText, systemMessage, isFirst, state: stateJson, hasButton: ctx.button ? 'yes' : 'no' } }];"""

CLAIM_ASSEMBLE = r"""const rows = $input.all().map(i => i.json).filter(r => r && r.msg_id);
const myMsgId = String($('Normalize Input').first().json.msg_id);
if (!rows.length) { return []; }
const sorted = rows.slice().sort((a, b) => (new Date(a.createdAt) - new Date(b.createdAt)) || ((a.id || 0) - (b.id || 0)));
const newest = sorted[sorted.length - 1];
if (String(newest.msg_id) !== myMsgId) { return []; }
const texts = sorted.map(r => String(r.text || ''));
let button = '';
for (const t of texts) { const m = t.match(/^\[button:([^\]]+)\]/); if (m) button = m[1]; }
const assembledText = texts.map(t => t.replace(/^\[button:[^\]]+\]\s*/, '')).join(String.fromCharCode(10));
const consumedMsgIds = sorted.map(r => r.msg_id);
const fragments = sorted.map(r => ({ wamid: r.msg_id, text: r.text }));
const ctx = $('Normalize Input').first().json;
return [{ json: { phone: ctx.phone, name: ctx.name, assembledText, button, consumedMsgIds, fragments, quotedId: ctx.quoted_id || '', forwarded: ctx.forwarded || '' } }];"""

STATE_ROW = r"""const out = $('Compose').first().json;
const logged = $input.first().json || {};
let history = [];
try { history = JSON.parse(logged.history || '[]'); } catch (e) { history = []; }
if (!Array.isArray(history)) history = [];
const rest = history.filter((m) => !(m && m.role === 'meta' && m.wamid === 'meta:state'));
if (out.reset) { return [{ json: { phone: out.phone, history: JSON.stringify(rest), write: 'yes' } }]; }
const st = out.new_state || { st: 'idle' };
rest.push({ wamid: 'meta:state', role: 'meta', text: JSON.stringify(st), ts: new Date().toISOString() });
return [{ json: { phone: out.phone, history: JSON.stringify(rest), write: 'yes' } }];"""

OUTBOUND_LOG = r"""const out = $('Compose').first().json;
const send = $input.first().json || {};
let wamid = '';
try { wamid = send.messages[0].id; } catch (e) { wamid = ''; }
const messages = [{ wamid: wamid, role: 'assistant', text: out.reply_text }];
return [{ json: { phone: out.phone, messages: JSON.stringify(messages) } }];"""

def code_node(var, name, code, pos, output):
    return f"""const {var} = node({{
  type: 'n8n-nodes-base.code',
  version: 2,
  config: {{
    name: '{name}',
    parameters: {{
      mode: 'runOnceForAllItems',
      language: 'javaScript',
      jsCode: `{js_literal(code)}`,
    }},
    position: [{pos[0]}, {pos[1]}],
  }},
  output: [{output}],
}});
"""

def main():
    parts = []
    parts.append("""import { workflow, node, trigger, languageModel, switchCase, expr } from '@n8n/workflow-sdk';

// GENERATED by scripts/build-conversation-sdk.py — edit the generator, not this file.
// Dads Clinic-WhatsApp AI Conversation, since 16 Nov 2026 (Scope A2): the booking dialogue is a
// deterministic state machine (function SM, identical in the Code nodes Decide / Decide 2 / Compose)
// driving WhatsApp interactive messages (buttons, lists, a URL button) and the tools of
// Dads Clinic-Booking Tools; the model (Claude Haiku 4.5) only extracts intent and entities and writes
// the free-text answers for info/administrative. Medical questions get a fixed reply.
// Design: second brain, orwatech/dad-clinic.md § The bot's upgrade; notes: context/whatsapp-ai-conversation.md.

const FRAG_TABLE = { __rl: true, mode: 'list', value: '5S97YF2YvHeXqlfX', cachedResultName: 'pending_chat_fragments' };
const HIST_TABLE = { __rl: true, mode: 'list', value: 'gsAdL9PoCUSCk2aG', cachedResultName: 'chat_history' };
const KNOW_TABLE = { __rl: true, mode: 'list', value: 'k1r4PvN2Yws3AfmO', cachedResultName: 'clinic_knowledge' };
const LOG_WF = { __rl: true, mode: 'list', value: '1wAcR92r1dWktqzH', cachedResultName: 'Dads Clinic-Log Messages to History' };
const TOOLS_WF = { __rl: true, mode: 'list', value: 'IE2DmTy16BoXemgy', cachedResultName: 'Dads Clinic-Booking Tools' };
// credentials bound by id (credentials_entity on CT 125) so an SDK update can never drop them
const CRED_WA_RAW = { id: 'Y1EuCsFwJILkYhHb', name: 'Clinic WhatsApp Access Token' };
const CRED_TG = { id: 'G3qkAApd1olrkwCv', name: 'Dads Clinic-Appointments Bot' };
const CRED_ANTHROPIC = { id: 'zo1al63VsFHgZc9I', name: 'Anthropic account' };
const PHONE_NUMBER_ID = '943723358817193';

const LOG_INPUT_SCHEMA = [
  { id: 'phone', displayName: 'phone', required: false, defaultMatch: false, display: true, canBeUsedToMatch: true, type: 'string', removed: false },
  { id: 'messages', displayName: 'messages', required: false, defaultMatch: false, display: true, canBeUsedToMatch: true, type: 'string', removed: false },
];

const TOOL_INPUT_SCHEMA = [
""" + schema_literal(TOOL_SCHEMA_FIELDS) + """
];

const HIST_COLUMNS = {
  mappingMode: 'defineBelow',
  value: { phone: expr('{{ $json.phone }}'), history: expr('{{ $json.history }}') },
  matchingColumns: ['phone'],
  schema: [
    { id: 'phone', displayName: 'phone', required: false, defaultMatch: false, display: true, type: 'string', readOnly: false, removed: false },
    { id: 'history', displayName: 'history', required: false, defaultMatch: false, display: true, type: 'string', readOnly: false, removed: false },
  ],
  attemptToConvertTypes: false,
  convertFieldsToString: false,
};

const subflowTrigger = trigger({
  type: 'n8n-nodes-base.executeWorkflowTrigger',
  version: 1.1,
  config: {
    name: 'When Executed by Parent',
    parameters: {
      inputSource: 'workflowInputs',
      workflowInputs: { values: [
        { name: 'phone', type: 'string' }, { name: 'text', type: 'string' }, { name: 'msg_id', type: 'string' },
        { name: 'name', type: 'string' }, { name: 'quoted_id', type: 'string' }, { name: 'forwarded', type: 'string' },
      ] },
    },
    position: [-1040, 200],
  },
  output: [{ phone: '962790000000', text: 'أهلين دكتور', msg_id: 'wamid.ABC', name: 'مريض', quoted_id: '', forwarded: '' }],
});

const normalizeInput = node({
  type: 'n8n-nodes-base.set',
  version: 3.4,
  config: {
    name: 'Normalize Input',
    parameters: {
      assignments: { assignments: [
        { id: 'n1', name: 'phone', value: expr('{{ $json.phone }}'), type: 'string' },
        { id: 'n2', name: 'text', value: expr('{{ $json.text }}'), type: 'string' },
        { id: 'n3', name: 'msg_id', value: expr('{{ $json.msg_id }}'), type: 'string' },
        { id: 'n4', name: 'name', value: expr('{{ $json.name }}'), type: 'string' },
        { id: 'n5', name: 'quoted_id', value: expr('{{ $json.quoted_id }}'), type: 'string' },
        { id: 'n6', name: 'forwarded', value: expr('{{ $json.forwarded }}'), type: 'string' },
      ] },
      options: {},
    },
    position: [-820, 200],
  },
  output: [{ phone: '962790000000', text: 'أهلين دكتور', msg_id: 'wamid.ABC', name: 'مريض', quoted_id: '', forwarded: '' }],
});

const appendFragment = node({
  type: 'n8n-nodes-base.dataTable',
  version: 1.1,
  config: {
    name: 'Append Fragment',
    parameters: {
      operation: 'upsert',
      dataTableId: FRAG_TABLE,
      matchType: 'allConditions',
      filters: { conditions: [{ keyName: 'msg_id', condition: 'eq', keyValue: expr('{{ $json.msg_id }}') }] },
      columns: {
        mappingMode: 'defineBelow',
        value: { phone: expr('{{ $json.phone }}'), text: expr('{{ $json.text }}'), msg_id: expr('{{ $json.msg_id }}') },
        matchingColumns: ['msg_id'],
        schema: [
          { id: 'phone', displayName: 'phone', required: false, defaultMatch: false, display: true, type: 'string', readOnly: false, removed: false },
          { id: 'text', displayName: 'text', required: false, defaultMatch: false, display: true, type: 'string', readOnly: false, removed: false },
          { id: 'msg_id', displayName: 'msg_id', required: false, defaultMatch: false, display: true, type: 'string', readOnly: false, removed: false },
        ],
        attemptToConvertTypes: false,
        convertFieldsToString: false,
      },
      options: {},
    },
    alwaysOutputData: true,
    position: [-600, 200],
  },
  output: [{ id: 1, createdAt: '2026-07-01T10:00:00.000Z' }],
});

const debounceWait = node({
  type: 'n8n-nodes-base.wait',
  version: 1.1,
  config: { name: 'Debounce Wait', parameters: { resume: 'timeInterval', amount: 5, unit: 'seconds' }, position: [-380, 200] },
  output: [{ id: 1 }],
});

const getFragments = node({
  type: 'n8n-nodes-base.dataTable',
  version: 1.1,
  config: {
    name: 'Get Fragments',
    parameters: {
      operation: 'get',
      dataTableId: FRAG_TABLE,
      matchType: 'allConditions',
      filters: { conditions: [{ keyName: 'phone', condition: 'eq', keyValue: expr("{{ $('Normalize Input').first().json.phone }}") }] },
      returnAll: true,
      orderBy: true,
      orderByColumn: 'createdAt',
      orderByDirection: 'ASC',
    },
    alwaysOutputData: true,
    position: [-160, 200],
  },
  output: [{ id: 1, phone: '962790000000', text: 'أهلين دكتور', msg_id: 'wamid.ABC', createdAt: '2026-07-01T10:00:00.000Z' }],
});
""")
    parts.append(code_node('claimAssemble', 'Claim & Assemble', CLAIM_ASSEMBLE, (60, 200), "{ phone: '962790000000', name: 'مريض', assembledText: 'أهلين دكتور', button: '', consumedMsgIds: ['wamid.ABC'], fragments: [{ wamid: 'wamid.ABC', text: 'أهلين دكتور' }], quotedId: '', forwarded: '' }"))
    parts.append("""
const loadHistory = node({
  type: 'n8n-nodes-base.dataTable',
  version: 1.1,
  config: {
    name: 'Load History',
    parameters: {
      operation: 'get',
      dataTableId: HIST_TABLE,
      matchType: 'allConditions',
      filters: { conditions: [{ keyName: 'phone', condition: 'eq', keyValue: expr('{{ $json.phone }}') }] },
      returnAll: false,
      limit: 1,
    },
    alwaysOutputData: true,
    position: [280, 120],
  },
  output: [{ phone: '962790000000', history: '[]' }],
});
""")
    parts.append(code_node('buildInboundLog', 'Build Inbound Log', r"""const ctx = $('Claim & Assemble').first().json;
const frags = Array.isArray(ctx.fragments) ? ctx.fragments : [];
const messages = frags.map(f => ({ wamid: f.wamid, role: 'user', text: f.text }));
return [{ json: { phone: ctx.phone, messages: JSON.stringify(messages) } }];""", (500, 120), "{ phone: '962790000000', messages: '[]' }"))
    parts.append("""
const logInbound = node({
  type: 'n8n-nodes-base.executeWorkflow',
  version: 1.3,
  config: {
    name: 'Log Inbound',
    parameters: {
      workflowId: LOG_WF,
      workflowInputs: { mappingMode: 'defineBelow', value: { phone: expr('{{ $json.phone }}'), messages: expr('{{ $json.messages }}') }, matchingColumns: [], schema: LOG_INPUT_SCHEMA, attemptToConvertTypes: false, convertFieldsToString: true },
      options: { waitForSubWorkflow: true },
    },
    position: [720, 120],
  },
  output: [{ phone: '962790000000', history: '[]' }],
});

const loadKnowledge = node({
  type: 'n8n-nodes-base.dataTable',
  version: 1.1,
  config: {
    name: 'Load Knowledge',
    parameters: {
      operation: 'get',
      dataTableId: KNOW_TABLE,
      matchType: 'allConditions',
      filters: { conditions: [{ keyName: 'key', condition: 'eq', keyValue: 'procedures' }] },
      returnAll: false,
      limit: 1,
    },
    alwaysOutputData: true,
    position: [940, 120],
  },
  output: [{ key: 'procedures', content: '# دليل عمليات العيادة ...' }],
});
""")
    parts.append(code_node('buildPrompt', 'Build Prompt', BUILD_PROMPT, (1160, 120), "{ phone: '962790000000', name: 'مريض', text: 'أهلين دكتور', systemMessage: '...', isFirst: true, state: '', hasButton: 'no' }"))
    parts.append("""
const claudeModel = languageModel({
  type: '@n8n/n8n-nodes-langchain.lmChatAnthropic',
  version: 1.3,
  config: {
    name: 'Claude Haiku',
    parameters: { model: { __rl: true, mode: 'list', value: 'claude-haiku-4-5-20251001', cachedResultName: 'Claude Haiku 4.5' }, options: { temperature: 0.2 } },
    credentials: { anthropicApi: CRED_ANTHROPIC },
    position: [1380, 360],
  },
});

const isButton = node({
  type: 'n8n-nodes-base.if',
  version: 2.2,
  config: {
    name: 'Is Button?',
    parameters: {
      conditions: {
        options: { caseSensitive: true, leftValue: '', typeValidation: 'loose', version: 2 },
        conditions: [{ id: 'b1', leftValue: expr('{{ $json.hasButton }}'), rightValue: 'yes', operator: { type: 'string', operation: 'equals' } }],
        combinator: 'and',
      },
      options: {},
    },
    position: [1380, 120],
  },
  output: [{ phone: '962790000000', text: 'x', systemMessage: '...', isFirst: false, state: '', hasButton: 'yes' }],
});

const clinicAgent = node({
  type: '@n8n/n8n-nodes-langchain.agent',
  version: 3.1,
  config: {
    name: 'Clinic AI Assistant',
    parameters: {
      promptType: 'define',
      text: expr('{{ $json.text }}'),
      hasOutputParser: false,
      options: { systemMessage: expr('{{ $json.systemMessage }}'), maxIterations: 2, enableStreaming: false },
    },
    subnodes: { model: claudeModel },
    position: [1600, 240],
  },
  output: [{ output: '{"intent":"booking","mood":"neutral","type":"clinic","when_text":"بكرة الساعة ٣","first_name":null,"last_name":null,"gender":null,"answer":null,"reply":""}' }],
});
""")
    parts.append(code_node('decide', 'Decide', GATHER + SM + DECIDE_TAIL, (1820, 120), "{ phone: '962790000000', need: 'yes', tool: { action: 'slots', phone: '962790000000', type: 'clinic', from: '', to: '', hint: '', pick: 'بكرة الساعة ٣', timezone: '', start_iso: '', first_name: '', last_name: '', gender: '', notes: '', trusted: 'yes', uid: '' } }"))
    parts.append(f"""
const needTool1 = node({{
  type: 'n8n-nodes-base.if',
  version: 2.2,
  config: {{
    name: 'Need Tool 1?',
    parameters: {{
      conditions: {{
        options: {{ caseSensitive: true, leftValue: '', typeValidation: 'loose', version: 2 }},
        conditions: [{{ id: 't1', leftValue: expr('{{{{ $json.need }}}}'), rightValue: 'yes', operator: {{ type: 'string', operation: 'equals' }} }}],
        combinator: 'and',
      }},
      options: {{}},
    }},
    position: [2040, 120],
  }},
  output: [{{ phone: '962790000000', need: 'yes', tool: {{ action: 'slots' }} }}],
}});

const toolCall1 = node({{
  type: 'n8n-nodes-base.executeWorkflow',
  version: 1.3,
  config: {{
    name: 'Tool Call 1',
    parameters: {{
      workflowId: TOOLS_WF,
      workflowInputs: {{
        mappingMode: 'defineBelow',
        value: {{
{tool_mapping(TOOL_SCHEMA_FIELDS)}
        }},
        matchingColumns: [],
        schema: TOOL_INPUT_SCHEMA,
        attemptToConvertTypes: false,
        convertFieldsToString: true,
      }},
      options: {{ waitForSubWorkflow: true }},
    }},
    onError: 'continueRegularOutput',
    position: [2260, 40],
  }},
  output: [{{ ok: true, days: [] }}],
}});
""")
    parts.append(code_node('decide2', 'Decide 2', GATHER + SM + DECIDE_TAIL, (2480, 120), "{ phone: '962790000000', need: 'no', out: {} }"))
    parts.append(f"""
const needTool2 = node({{
  type: 'n8n-nodes-base.if',
  version: 2.2,
  config: {{
    name: 'Need Tool 2?',
    parameters: {{
      conditions: {{
        options: {{ caseSensitive: true, leftValue: '', typeValidation: 'loose', version: 2 }},
        conditions: [{{ id: 't2', leftValue: expr('{{{{ $json.need }}}}'), rightValue: 'yes', operator: {{ type: 'string', operation: 'equals' }} }}],
        combinator: 'and',
      }},
      options: {{}},
    }},
    position: [2700, 120],
  }},
  output: [{{ phone: '962790000000', need: 'yes', tool: {{ action: 'book' }} }}],
}});

const toolCall2 = node({{
  type: 'n8n-nodes-base.executeWorkflow',
  version: 1.3,
  config: {{
    name: 'Tool Call 2',
    parameters: {{
      workflowId: TOOLS_WF,
      workflowInputs: {{
        mappingMode: 'defineBelow',
        value: {{
{tool_mapping(TOOL_SCHEMA_FIELDS)}
        }},
        matchingColumns: [],
        schema: TOOL_INPUT_SCHEMA,
        attemptToConvertTypes: false,
        convertFieldsToString: true,
      }},
      options: {{ waitForSubWorkflow: true }},
    }},
    onError: 'continueRegularOutput',
    position: [2920, 40],
  }},
  output: [{{ ok: true, uid: 'abc' }}],
}});
""")
    parts.append(code_node('compose', 'Compose', GATHER + SM + COMPOSE_TAIL, (3140, 120), "{ phone: '962790000000', payload: { messaging_product: 'whatsapp', to: '962790000000', type: 'text', text: { body: 'x' } }, reply_text: 'x', new_state: { st: 'idle' }, intent: 'booking', mood: 'neutral', tools_used: 'slots', state_summary: 'idle' }"))
    parts.append("""
const sendMessage = node({
  type: 'n8n-nodes-base.httpRequest',
  version: 4.3,
  config: {
    name: 'Send WhatsApp Message',
    parameters: {
      method: 'POST',
      url: 'https://graph.facebook.com/v21.0/943723358817193/messages',
      authentication: 'genericCredentialType',
      genericAuthType: 'httpBearerAuth',
      sendHeaders: true,
      specifyHeaders: 'keypair',
      headerParameters: { parameters: [{ name: 'Content-Type', value: 'application/json' }] },
      sendBody: true,
      contentType: 'json',
      specifyBody: 'json',
      jsonBody: expr('{{ JSON.stringify($json.payload) }}'),
      options: {},
    },
    credentials: { httpBearerAuth: CRED_WA_RAW },
    position: [3360, 120],
  },
  output: [{ messaging_product: 'whatsapp', messages: [{ id: 'wamid.XYZ' }] }],
});
""")
    parts.append(code_node('buildOutboundLog', 'Build Outbound Log', OUTBOUND_LOG, (3580, 120), "{ phone: '962790000000', messages: '[]' }"))
    parts.append("""
const logOutbound = node({
  type: 'n8n-nodes-base.executeWorkflow',
  version: 1.3,
  config: {
    name: 'Log Outbound',
    parameters: {
      workflowId: LOG_WF,
      workflowInputs: { mappingMode: 'defineBelow', value: { phone: expr('{{ $json.phone }}'), messages: expr('{{ $json.messages }}') }, matchingColumns: [], schema: LOG_INPUT_SCHEMA, attemptToConvertTypes: false, convertFieldsToString: true },
      options: { waitForSubWorkflow: true },
    },
    position: [3800, 120],
  },
  output: [{ phone: '962790000000', history: '[]' }],
});
""")
    parts.append(code_node('stateRow', 'State Row', STATE_ROW, (4020, 120), "{ phone: '962790000000', history: '[]', write: 'yes' }"))
    parts.append("""
const saveState = node({
  type: 'n8n-nodes-base.dataTable',
  version: 1.1,
  config: {
    name: 'Save State',
    parameters: {
      operation: 'upsert',
      dataTableId: HIST_TABLE,
      matchType: 'allConditions',
      filters: { conditions: [{ keyName: 'phone', condition: 'eq', keyValue: expr('{{ $json.phone }}') }] },
      columns: HIST_COLUMNS,
      options: {},
    },
    alwaysOutputData: true,
    position: [4240, 120],
  },
  output: [{ phone: '962790000000', history: '[]' }],
});

const logTelegram = node({
  type: 'n8n-nodes-base.telegram',
  version: 1.2,
  config: {
    name: 'Log to Telegram',
    onError: 'continueRegularOutput',
    parameters: {
      resource: 'message',
      operation: 'sendMessage',
      chatId: '211021550',
      text: expr("واتساب من {{ $('Compose').first().json.phone }}:\\n{{ $('Claim & Assemble').first().json.button ? '[زر: ' + $('Claim & Assemble').first().json.button + '] ' : '' }}{{ $('Claim & Assemble').first().json.assembledText }}\\n\\nالتصنيف: {{ $('Compose').first().json.intent }} ({{ $('Compose').first().json.mood }})\\nالحالة: {{ $('Compose').first().json.state_summary }}\\nالرد: {{ $('Compose').first().json.reply_text }}\\n\\nالأدوات: {{ $('Compose').first().json.tools_used }}"),
      additionalFields: { appendAttribution: false },
    },
    credentials: { telegramApi: CRED_TG },
    position: [4460, 120],
  },
  output: [{ ok: true }],
});

const isReset = node({
  type: 'n8n-nodes-base.if',
  version: 2.2,
  config: {
    name: 'Is Reset?',
    parameters: {
      conditions: {
        options: { caseSensitive: true, leftValue: '', typeValidation: 'loose', version: 2 },
        conditions: [{ id: 'r1', leftValue: expr("{{ $('Compose').first().json.intent }}"), rightValue: 'reset', operator: { type: 'string', operation: 'equals' } }],
        combinator: 'and',
      },
      options: {},
    },
    position: [4680, 120],
  },
  output: [{ intent: 'reset' }],
});

const clearHistory = node({
  type: 'n8n-nodes-base.dataTable',
  version: 1.1,
  config: {
    name: 'Clear History',
    parameters: {
      operation: 'deleteRows',
      dataTableId: HIST_TABLE,
      matchType: 'allConditions',
      filters: { conditions: [{ keyName: 'phone', condition: 'eq', keyValue: expr("{{ $('Compose').first().json.phone }}") }] },
      options: {},
    },
    alwaysOutputData: true,
    position: [4900, 120],
  },
  output: [{ id: 1 }],
});

const classify = switchCase({
  version: 3.4,
  config: {
    name: 'Switch Classification',
    parameters: {
      rules: { values: [
        { conditions: { options: { caseSensitive: true, leftValue: '', typeValidation: 'loose', version: 3 }, conditions: [{ id: 'c1', leftValue: expr('{{ $json.intent }}'), rightValue: 'medical', operator: { type: 'string', operation: 'equals' } }], combinator: 'and' }, renameOutput: true, outputKey: 'medical' },
        { conditions: { options: { caseSensitive: true, leftValue: '', typeValidation: 'loose', version: 3 }, conditions: [{ id: 'c2', leftValue: expr('{{ $json.intent }}'), rightValue: 'administrative', operator: { type: 'string', operation: 'equals' } }], combinator: 'and' }, renameOutput: true, outputKey: 'administrative' },
      ] },
      looseTypeValidation: true,
      options: {},
    },
    position: [3360, 420],
  },
});

const sendToDoctor = node({
  type: 'n8n-nodes-base.telegram',
  version: 1.2,
  config: {
    name: 'Send to Doctor',
    onError: 'continueRegularOutput',
    parameters: {
      resource: 'message',
      operation: 'sendMessage',
      chatId: '1491333235',
      text: expr("رسالة طبية من الرقم {{ $('Compose').first().json.phone }}:\\n{{ $('Claim & Assemble').first().json.assembledText }}"),
      additionalFields: { appendAttribution: false },
    },
    credentials: { telegramApi: CRED_TG },
    position: [3580, 360],
  },
  output: [{ ok: true }],
});

const sendToAssistant = node({
  type: 'n8n-nodes-base.telegram',
  version: 1.2,
  config: {
    name: 'Send to Assistant',
    onError: 'continueRegularOutput',
    parameters: {
      resource: 'message',
      operation: 'sendMessage',
      chatId: '7859418734',
      text: expr("رسالة إدارية من الرقم {{ $('Compose').first().json.phone }}:\\n{{ $('Claim & Assemble').first().json.assembledText }}"),
      additionalFields: { appendAttribution: false },
    },
    credentials: { telegramApi: CRED_TG },
    position: [3580, 500],
  },
  output: [{ ok: true }],
});

const splitConsumed = node({
  type: 'n8n-nodes-base.splitOut',
  version: 1,
  config: { name: 'Split Consumed Ids', parameters: { fieldToSplitOut: 'consumedMsgIds', include: 'noOtherFields', options: { destinationFieldName: 'msg_id' } }, position: [280, 380] },
  output: [{ msg_id: 'wamid.ABC' }],
});

const deleteFragment = node({
  type: 'n8n-nodes-base.dataTable',
  version: 1.1,
  config: {
    name: 'Delete Fragment',
    parameters: {
      operation: 'deleteRows',
      dataTableId: FRAG_TABLE,
      matchType: 'allConditions',
      filters: { conditions: [{ keyName: 'msg_id', condition: 'eq', keyValue: expr('{{ $json.msg_id }}') }] },
      options: {},
    },
    alwaysOutputData: true,
    position: [500, 380],
  },
  output: [{ id: 1 }],
});

export default workflow('whatsapp-ai-conversation', 'Dads Clinic-WhatsApp AI Conversation')
  .add(subflowTrigger)
  .to(normalizeInput)
  .to(appendFragment)
  .to(debounceWait)
  .to(getFragments)
  .to(claimAssemble)
  .to(loadHistory)
  .to(buildInboundLog)
  .to(logInbound)
  .to(loadKnowledge)
  .to(buildPrompt)
  .to(isButton.onTrue(decide).onFalse(clinicAgent.to(decide)))
  .add(decide)
  .to(needTool1.onTrue(toolCall1.to(decide2)).onFalse(decide2))
  .add(decide2)
  .to(needTool2.onTrue(toolCall2.to(compose)).onFalse(compose))
  .add(compose)
  .to(sendMessage)
  .to(buildOutboundLog)
  .to(logOutbound)
  .to(stateRow)
  .to(saveState)
  .to(logTelegram)
  .to(isReset)
  .to(clearHistory)
  .add(compose)
  .to(classify.onCase(0, sendToDoctor).onCase(1, sendToAssistant))
  .add(claimAssemble)
  .to(splitConsumed)
  .to(deleteFragment);
""")
    src = ''.join(parts)
    with open(OUT, 'w') as f:
        f.write(src)
    print('wrote', OUT, len(src), 'chars')

if __name__ == '__main__':
    main()
