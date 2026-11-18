const NL = String.fromCharCode(10);
const ctx = $('Claim & Assemble').first().json;
const bp = $('Build Prompt').first().json || {};
const FALLBACK = 'عذرًا، تعذّر عليّ إتمام طلبك الآن. يمكنك إدارة مواعيدك من https://abuobaydatajjarrah.com/bookings/ أو الاتصال بالعيادة على 0798872899.';
function cleanReply(s) {
  if (typeof s !== 'string') return '';
  return s
    .replace(/[⁠​‌‍‎‏﻿]/g, '')
    .replace(/[*_`]/g, '')
    .replace(/^[ \t]*[•▪‣·]\s*/gm, '')
    .replace(/^[ \t]*[-–—]\s+/gm, '')
    .replace(/[ \t]{2,}/g, ' ')
    .replace(new RegExp(NL + '{3,}', 'g'), NL + NL)
    .trim();
}
function parseAi(r) {
  if (r && typeof r === 'object' && (r.reply != null || r.intent != null)) return r;
  const s = String(r == null ? '' : r);
  const a = s.indexOf('{'); const b = s.lastIndexOf('}');
  if (a !== -1 && b !== -1 && b > a) { try { return JSON.parse(s.slice(a, b + 1)); } catch (e) {} }
  return { intent: 'info', reply: s.trim() };
}
function parseObs(o) {
  let v = o;
  if (typeof v === 'string') { try { v = JSON.parse(v); } catch (e) { return null; } }
  if (Array.isArray(v)) v = v[0];
  return (v && typeof v === 'object') ? v : null;
}
let intent = 'booking', reply = '', card = null, state = 'idle';
const trace = [];
if (bp.direct === 'yes') {
  let r = {};
  try { r = $('Direct Tool').first().json || {}; } catch (e) { r = {}; }
  reply = r.message_ar || r.error_ar || FALLBACK;
  trace.push(bp.direct_tool + ' → ' + (r.ok ? (r.done || 'ok') : ('✗ ' + (r.error || 'error'))));
} else {
  let agentOut = {};
  try { agentOut = $('Clinic AI Assistant').first().json || {}; } catch (e) { agentOut = {}; }
  const ai = parseAi(agentOut.output);
  intent = ai.intent || 'info';
  reply = cleanReply(ai.reply != null ? String(ai.reply) : '');
  const steps = Array.isArray(agentOut.intermediateSteps) ? agentOut.intermediateSteps : [];
  for (const s of steps) {
    const act = (s && s.action) || {};
    const o = parseObs(s && s.observation);
    let inp = ''; try { inp = JSON.stringify(act.toolInput || {}); } catch (e) { inp = ''; }
    if (inp.length > 120) inp = inp.slice(0, 120) + '…';
    let mark = '?';
    if (o) {
      mark = o.ok === false ? ('✗ ' + (o.error || '')) : (o.done ? o.done : (o.awaiting_confirmation ? 'confirm card' : (o.found === true ? 'found' : (o.found === false ? 'nearest' : 'ok'))));
      if (o.card) card = o.card;                         // the last card wins
      if (o.done) { card = null; state = 'idle'; }        // a committed action clears any earlier card
      if (o.awaiting_confirmation) state = 'pending';
    }
    trace.push((act.tool || '?') + ' ' + inp + ' → ' + mark);
  }
  // the model must never leak tool markup or an empty reply to a patient
  if (/<invoke|<parameter|<function|antml:|tool_use/i.test(reply)) reply = '';
  if (!reply && !card) reply = FALLBACK;
  if (intent === 'reset') { reply = 'تم مسح محادثتنا السابقة بنجاح. يسعدنا خدمتك في أي وقت — ابدأ متى شئت بمحادثة جديدة. دمت بخير!'; card = null; }
  if (!bp.isFirst) reply = reply.replace(/^\s*أنا المساعد الآلي لعيادة الدكتور مؤمن ديرانية[.،]?\s*/, '');
  if (intent === 'medical') {
    reply = (bp.isFirst ? 'أنا المساعد الآلي لعيادة الدكتور مؤمن ديرانية. ' : '') + 'سؤالك وصل إلى الدكتور مؤمن وسيُجيبك عليه بنفسه، ويمكنك الاتصال به مباشرة على 0799133299. وإن أحببت أحجز لك موعدًا للاستشارة في العيادة أو عن بُعد.';
    card = null;
  }
}
let payload, replyText;
if (card && Array.isArray(card.buttons) && card.buttons.length) {
  const body = (card.fixed ? card.body : (reply || card.body)).slice(0, 1000);
  payload = { messaging_product: 'whatsapp', to: ctx.phone, type: 'interactive', interactive: { type: 'button', body: { text: body }, action: { buttons: card.buttons.slice(0, 3).map((b) => ({ type: 'reply', reply: { id: String(b.id).slice(0, 200), title: String(b.title).slice(0, 20) } })) } } };
  replyText = body + NL + '[' + card.buttons.map((b) => b.title).join(' | ') + ']';
} else if (card && Array.isArray(card.rows) && card.rows.length) {
  const label = String(card.label || 'اختر').slice(0, 20);
  const listed = card.rows.map((r) => r.title).join(NL);
  const head = card.fixed ? card.body : (reply || card.body);
  const body = (head + NL + NL + listed + NL + NL + 'اضغط «' + label + '» ثم اختر.').slice(0, 1000);   // WhatsApp hides list rows behind the button
  payload = { messaging_product: 'whatsapp', to: ctx.phone, type: 'interactive', interactive: { type: 'list', body: { text: body }, action: { button: label, sections: [{ title: 'الخيارات', rows: card.rows.slice(0, 10).map((r) => { const row = { id: String(r.id).slice(0, 200), title: String(r.title).slice(0, 24) }; if (r.desc) row.description = String(r.desc).slice(0, 72); return row; }) }] } } };
  replyText = body;
} else {
  payload = { messaging_product: 'whatsapp', to: ctx.phone, type: 'text', text: { preview_url: false, body: reply } };
  replyText = reply;
}
return [{ json: { phone: ctx.phone, payload, reply_text: replyText, intent, mood: '-', state_summary: state, new_state: { st: state }, tools_used: (trace.join(NL) || 'لا شيء').replace(/[_*\[\]\x60]/g, ' ') } }];
