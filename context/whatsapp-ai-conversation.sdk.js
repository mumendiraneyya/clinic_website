import { workflow, node, trigger, tool, fromAi, languageModel, newCredential, switchCase, expr } from '@n8n/workflow-sdk';

// Dads Clinic-WhatsApp AI Conversation — the sub-workflow behind the clinic's WhatsApp assistant.
// Since 16 Nov 2026 the agent has three tools (Dads Clinic-Booking Tools, booking-tools.sdk.js):
// clinic_slots, clinic_book, clinic_my_bookings. The prompt no longer states hours or a list of
// specialities; availability comes from the calendar through the tools and medical questions are
// never answered or judged by the bot. Design: second brain, orwatech/dad-clinic.md § The bot's upgrade.

const FRAG_TABLE = { __rl: true, mode: 'list', value: '5S97YF2YvHeXqlfX', cachedResultName: 'pending_chat_fragments' };
const HIST_TABLE = { __rl: true, mode: 'list', value: 'gsAdL9PoCUSCk2aG', cachedResultName: 'chat_history' };
const KNOW_TABLE = { __rl: true, mode: 'list', value: 'k1r4PvN2Yws3AfmO', cachedResultName: 'clinic_knowledge' };
const LOG_WF = { __rl: true, mode: 'list', value: '1wAcR92r1dWktqzH', cachedResultName: 'Dads Clinic-Log Messages to History' };
const TOOLS_WF = { __rl: true, mode: 'list', value: 'IE2DmTy16BoXemgy', cachedResultName: 'Dads Clinic-Booking Tools' };
// credentials bound by id (credentials_entity on CT 125): the MCP resolves names loosely and must never drop these on an update
const CRED_WA = { id: 'pSEpLEFF6tgEyfPR', name: 'Dads Clinic-Whatsapp Business' };
const CRED_TG = { id: 'G3qkAApd1olrkwCv', name: 'Dads Clinic-Appointments Bot' };
const CRED_ANTHROPIC = { id: 'zo1al63VsFHgZc9I', name: 'Anthropic account' };

const LOG_INPUT_SCHEMA = [
  { id: 'phone', displayName: 'phone', required: false, defaultMatch: false, display: true, canBeUsedToMatch: true, type: 'string', removed: false },
  { id: 'messages', displayName: 'messages', required: false, defaultMatch: false, display: true, canBeUsedToMatch: true, type: 'string', removed: false },
];

const TOOL_INPUT_SCHEMA = [
  { id: 'action', displayName: 'action', required: false, defaultMatch: false, display: true, canBeUsedToMatch: true, type: 'string', removed: false },
  { id: 'phone', displayName: 'phone', required: false, defaultMatch: false, display: true, canBeUsedToMatch: true, type: 'string', removed: false },
  { id: 'type', displayName: 'type', required: false, defaultMatch: false, display: true, canBeUsedToMatch: true, type: 'string', removed: false },
  { id: 'from', displayName: 'from', required: false, defaultMatch: false, display: true, canBeUsedToMatch: true, type: 'string', removed: false },
  { id: 'to', displayName: 'to', required: false, defaultMatch: false, display: true, canBeUsedToMatch: true, type: 'string', removed: false },
  { id: 'hint', displayName: 'hint', required: false, defaultMatch: false, display: true, canBeUsedToMatch: true, type: 'string', removed: false },
  { id: 'pick', displayName: 'pick', required: false, defaultMatch: false, display: true, canBeUsedToMatch: true, type: 'string', removed: false },
  { id: 'timezone', displayName: 'timezone', required: false, defaultMatch: false, display: true, canBeUsedToMatch: true, type: 'string', removed: false },
  { id: 'start_iso', displayName: 'start_iso', required: false, defaultMatch: false, display: true, canBeUsedToMatch: true, type: 'string', removed: false },
  { id: 'first_name', displayName: 'first_name', required: false, defaultMatch: false, display: true, canBeUsedToMatch: true, type: 'string', removed: false },
  { id: 'last_name', displayName: 'last_name', required: false, defaultMatch: false, display: true, canBeUsedToMatch: true, type: 'string', removed: false },
  { id: 'gender', displayName: 'gender', required: false, defaultMatch: false, display: true, canBeUsedToMatch: true, type: 'string', removed: false },
  { id: 'notes', displayName: 'notes', required: false, defaultMatch: false, display: true, canBeUsedToMatch: true, type: 'string', removed: false },
];

// the patient's phone always comes from the conversation, never from the model
const PHONE_FROM_PARENT = expr("{{ $('Claim & Assemble').first().json.phone }}");

const subflowTrigger = trigger({
  type: 'n8n-nodes-base.executeWorkflowTrigger',
  version: 1.1,
  config: {
    name: 'When Executed by Parent',
    parameters: {
      inputSource: 'workflowInputs',
      workflowInputs: {
        values: [
          { name: 'phone', type: 'string' },
          { name: 'text', type: 'string' },
          { name: 'msg_id', type: 'string' },
          { name: 'name', type: 'string' },
          { name: 'quoted_id', type: 'string' },
          { name: 'forwarded', type: 'string' },
        ],
      },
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
      assignments: {
        assignments: [
          { id: 'n1', name: 'phone', value: expr('{{ $json.phone }}'), type: 'string' },
          { id: 'n2', name: 'text', value: expr('{{ $json.text }}'), type: 'string' },
          { id: 'n3', name: 'msg_id', value: expr('{{ $json.msg_id }}'), type: 'string' },
          { id: 'n4', name: 'name', value: expr('{{ $json.name }}'), type: 'string' },
          { id: 'n5', name: 'quoted_id', value: expr('{{ $json.quoted_id }}'), type: 'string' },
          { id: 'n6', name: 'forwarded', value: expr('{{ $json.forwarded }}'), type: 'string' },
        ],
      },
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
        value: {
          phone: expr('{{ $json.phone }}'),
          text: expr('{{ $json.text }}'),
          msg_id: expr('{{ $json.msg_id }}'),
        },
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
  config: {
    name: 'Debounce Wait',
    parameters: { resume: 'timeInterval', amount: 15, unit: 'seconds' },
    position: [-380, 200],
  },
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

const claimAssemble = node({
  type: 'n8n-nodes-base.code',
  version: 2,
  config: {
    name: 'Claim & Assemble',
    parameters: {
      mode: 'runOnceForAllItems',
      language: 'javaScript',
      jsCode: `const rows = $input.all().map(i => i.json).filter(r => r && r.msg_id);
const myMsgId = String($('Normalize Input').first().json.msg_id);
if (!rows.length) { return []; }
const sorted = rows.slice().sort((a, b) => (new Date(a.createdAt) - new Date(b.createdAt)) || ((a.id || 0) - (b.id || 0)));
const newest = sorted[sorted.length - 1];
if (String(newest.msg_id) !== myMsgId) { return []; }
const assembledText = sorted.map(r => r.text).join(String.fromCharCode(10));
const consumedMsgIds = sorted.map(r => r.msg_id);
const fragments = sorted.map(r => ({ wamid: r.msg_id, text: r.text }));
const ctx = $('Normalize Input').first().json;
return [{ json: { phone: ctx.phone, name: ctx.name, assembledText, consumedMsgIds, fragments, quotedId: ctx.quoted_id || '', forwarded: ctx.forwarded || '' } }];`,
    },
    position: [60, 200],
  },
  output: [{ phone: '962790000000', name: 'مريض', assembledText: 'أهلين دكتور، كم سعر عملية المرارة؟', consumedMsgIds: ['wamid.ABC', 'wamid.DEF'], fragments: [{ wamid: 'wamid.ABC', text: 'أهلين دكتور' }], quotedId: '', forwarded: '' }],
});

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

const buildInboundLog = node({
  type: 'n8n-nodes-base.code',
  version: 2,
  config: {
    name: 'Build Inbound Log',
    parameters: {
      mode: 'runOnceForAllItems',
      language: 'javaScript',
      jsCode: `const ctx = $('Claim & Assemble').first().json;
const frags = Array.isArray(ctx.fragments) ? ctx.fragments : [];
const messages = frags.map(f => ({ wamid: f.wamid, role: 'user', text: f.text }));
return [{ json: { phone: ctx.phone, messages: JSON.stringify(messages) } }];`,
    },
    position: [500, 120],
  },
  output: [{ phone: '962790000000', messages: '[]' }],
});

const logInbound = node({
  type: 'n8n-nodes-base.executeWorkflow',
  version: 1.3,
  config: {
    name: 'Log Inbound',
    parameters: {
      workflowId: LOG_WF,
      workflowInputs: {
        mappingMode: 'defineBelow',
        value: { phone: expr('{{ $json.phone }}'), messages: expr('{{ $json.messages }}') },
        matchingColumns: [],
        schema: LOG_INPUT_SCHEMA,
        attemptToConvertTypes: false,
        convertFieldsToString: true,
      },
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

const buildPrompt = node({
  type: 'n8n-nodes-base.code',
  version: 2,
  config: {
    name: 'Build Prompt',
    parameters: {
      mode: 'runOnceForAllItems',
      language: 'javaScript',
      jsCode: `const NL = String.fromCharCode(10);
const ctx = $('Claim & Assemble').first().json;
const histRow = $('Load History').first().json || {};
const knowRow = $('Load Knowledge').first().json || {};
let history = [];
try { history = JSON.parse(histRow.history || '[]'); } catch (e) { history = []; }
if (!Array.isArray(history)) history = [];
let storedTz = null, draft = null;
for (const m of history) {
  if (m && m.role === 'meta' && m.wamid === 'meta:timezone') { try { storedTz = JSON.parse(m.text); } catch (e) { storedTz = null; } }
  if (m && m.role === 'meta' && m.wamid === 'meta:draft') { try { draft = JSON.parse(m.text); } catch (e) { draft = null; } }
}
const draftAgeMin = draft && draft.at ? (Date.now() - new Date(draft.at).getTime()) / 60000 : null;
if (draft && (draftAgeMin == null || draftAgeMin > 180)) draft = null;
const draftBlock = draft ? [
  '## حجز جارٍ لم يُثبَّت بعد (حالة محفوظة — أكمله ولا تبدأ من جديد):',
  '- الموعد الذي اختاره المريض: ' + (draft.type === 'remote' ? 'استشارة عن بُعد بالفيديو' : 'موعد في العيادة') + '، ' + draft.label_ar + ' الساعة ' + draft.t + '.',
  '- الناقص لإتمامه: الاسم الأول واسم العائلة والجنس إن لم تكن في المحادثة، ثم تأكيد المريض الصريح. إذا كانت رسالة المريض الحالية تعطي اسمه أو جنسه أو تأكيده فهي استكمال لهذا الحجز (النية booking)، فاستكمل: اطلب الناقص أو، إن اكتمل كل شيء وأكّد، استدع clinic_book (يمكنك ترك start_iso فارغًا فتستخدم الأداة هذا الموعد المحفوظ).',
  '- إذا طلب المريض موعدًا آخر فاستدع clinic_slots مع كلامه في pick ليُستبدل هذا الموعد.',
].join(NL) : '';
const convo = history.filter(m => m && m.role !== 'meta');
const isFirst = convo.length === 0;
const nowAmman = new Date().toLocaleString('ar-JO', { timeZone: 'Asia/Amman', dateStyle: 'full', timeStyle: 'short' });
const getText = (m) => (m && m.text != null) ? m.text : ((m && m.content != null) ? m.content : '');
let turns = [];
for (const m of convo) {
  const role = (m.role === 'assistant') ? 'assistant' : 'user';
  const t = getText(m);
  const last = turns[turns.length - 1];
  if (last && last.role === role) { last.text += NL + t; } else { turns.push({ role, text: t }); }
}
const historyText = turns.length ? turns.map(t => (t.role === 'assistant' ? 'المساعد: ' : 'المريض: ') + t.text).join(NL) : 'لا توجد محادثة سابقة.';
let quotedNote = '';
const quotedId = ctx.quotedId ? String(ctx.quotedId) : '';
if (quotedId) {
  const q = convo.find(m => m && String(m.wamid) === quotedId);
  if (q) { const who = (q.role === 'assistant') ? 'المساعد' : 'المريض'; quotedNote = '[ردًّا على رسالة ' + who + ': «' + getText(q) + '»]' + NL; }
  else { quotedNote = '[ردًّا على رسالة سابقة]' + NL; }
}
const forwardedTag = (ctx.forwarded && String(ctx.forwarded) !== 'false' && String(ctx.forwarded) !== '') ? '(رسالة محوّلة) ' : '';
const knowledge = (knowRow && knowRow.content) ? knowRow.content : 'غير متوفر حاليًا.';
const tzLine = storedTz && storedTz.timezone ? ('- المنطقة الزمنية المعروفة لهذا المريض (محفوظة من محادثة سابقة): ' + storedTz.timezone) : '- المنطقة الزمنية للمريض: غير معروفة بعد (تحددها أداة clinic_slots تلقائيًا من رقمه أو تسأل عنها).';
const clinicInfo = [
  'أنت المساعد الآلي لعيادة الدكتور مؤمن ديرانية (أبو عبيدة الجرّاح). تجيب على استفسارات المرضى عبر واتساب باللغة العربية بأسلوب مهذب ومختصر، وتستطيع حجز المواعيد داخل المحادثة باستخدام الأدوات.',
  '',
  'معلومات العيادة:',
  '- الطبيب: د. مؤمن مأمون ديرانية، استشاري الجراحة العامة والتنظيرية',
  '- المؤهلات: FRCS Edinburgh، ثلاثة عقود خبرة',
  '- التقنيات: المنظار والليزر المتخصص',
  '- رسوم الكشف: 25 دينارًا أردنيًا',
  '- الموقع: مجمع عيادات النور التخصصية، الطابق الثاني، 13 شارع عبد الله بن جبير، عمّان',
  '- أيام وساعات العمل والمواعيد المتاحة: تُقرأ من تقويم العيادة عبر الأداة clinic_slots فقط، ولا تُذكر من الذاكرة أبدًا.',
  '- رقم العيادة (الاستقبال): 0798872899',
  '- رقم الطبيب: 0799133299',
  '- رابط الحجز على الموقع: https://abuobaydatajjarrah.com/bookings/',
  '- نوعا الاستشارة: في العيادة (clinic) أو عن بُعد بالفيديو (remote). الافتراضي دائمًا العيادة؛ لا تختر remote إلا إذا طلب المريض ذلك بكلماته في هذه المحادثة (عن بُعد، فيديو، أونلاين) — كون المريض خارج الأردن لا يعني أنه يريد استشارة عن بُعد. الاستشارة عن بُعد تُعرض أوقاتها بتوقيت المريض.',
  '- رقم هاتف المريض الحالي (واتساب): ' + ctx.phone + ' — موثّق تلقائيًا؛ لا تسأل المريض عن رقمه ولا تطلب تأكيده.',
  tzLine,
].join(NL);
const toolsInfo = [
  'الأدوات المتاحة لك (استخدمها بدل التخمين):',
  '- clinic_slots: المواعيد المتاحة فعليًا من تقويم العيادة لنوع الاستشارة (type: clinic أو remote) ضمن مدى تواريخ (from/to: تاريخ YYYY-MM-DD أو اسم يوم أو today أو tomorrow أو next_week؛ الافتراضي الأيام السبعة القادمة). تعيد الأيام (label_ar) مع ملخص لكل يوم (summary_ar) وأوقاتها (t) بتوقيت المريض، وقيمة s لكل موعد وهي ما يُحجز به. عندما يذكر المريض يومًا أو وقتًا يريده (مثل: الثلاثاء عشرة وثلث، بكرة الساعة ٣) مرّر كلامه كما هو في pick ولا تفسر الوقت بنفسك: تعيد pick.found=true مع الموعد المطابق (s, t, label_ar) أو found=false مع أقرب الأوقات في nearest. إذا أعادت needs_hint فاسأل المريض question_ar كما هو، ثم أعد استدعاءها مع إجابته في hint. أي سؤال عن أيام العمل أو ساعاته أو هل الدكتور موجود في يوم أو وقت معين يُجاب عليه من هذه الأداة فقط: يوم بلا مواعيد في days_without_slots_ar يعني أنه لا تتوفر فيه مواعيد.',
  '- clinic_book: تثبيت الحجز للموعد الذي اختاره المريض عبر pick (محفوظ تلقائيًا). المعاملات: first_name، last_name، gender (ذكر أو أنثى)، notes (اختياري). لا تستدعها إلا بعد أن يجيب المريض بنعم على سؤال تأكيد صريح طرحته عليه؛ الأداة ترفض الحجز إن لم يكن قد أكّد في رسالته الأخيرة.',
  '- clinic_my_bookings: مواعيد المريض الحالية القادمة مع الوقت المتبقي (starts_in_ar). استخدمها عند سؤاله عن موعده أو متى موعده أو كم بقي عليه.',
  'قواعد الأدوات (ملزمة): لا تكتب تاريخًا أو وقتًا أو يومًا من عندك أبدًا، ولا تحسب فروق التوقيت أو الوقت المتبقي بنفسك؛ انقل ما تعيده الأدوات (label_ar، t، when_ar، starts_in_ar) كما هو. اذكر timezone_note_ar مرة واحدة عند عرض المواعيد. إذا أعادت أداة ok=false فاتبع ما في error_ar. إذا أعادت أداة خطأ تقنيًا (نص يبدأ بـ There was an error) فلا تكررها أكثر من مرة واحدة: اعتذر للمريض بأن النظام لا يستجيب الآن واقترح الحجز من https://abuobaydatajjarrah.com/bookings/ أو الاتصال بالعيادة على 0798872899.',
].join(NL);
const instructions = [
  'صنّف نية المريض إلى واحدة من:',
  '- "info": سؤال عن معلومات العيادة أو العمليات أو الأسعار أو محادثة عامة — أجب مباشرة مستعينًا بمرجع العمليات أعلاه. إن سُئلت عن عملية أو حالة غير موجودة في مرجع العمليات فلا تقل إن العيادة لا تجريها أو أنها ليست من اختصاصها؛ عاملها كسؤال طبي ("medical").',
  '- "medical": أي سؤال طبي: عن حالة أو أعراض أو علاج أو تخدير أو هل تُجرى عملية معينة أو هل يعالج الدكتور حالة معينة أو أي حكم طبي. لا تجب عليه مهما بدا بسيطًا، ولا تقرر أبدًا أن حالة ما ليست من اختصاص العيادة أو أن الدكتور لا يعالجها — هذا قرار الدكتور وحده. عند هذه النية يُستبدل ردّك تلقائيًا برسالة ثابتة تخبر المريض أن سؤاله وصل إلى الدكتور وتذكر رقمه وتعرض الحجز؛ فاكتب في reply جملة قصيرة بالمعنى نفسه فقط.',
  '- "administrative": موضوع إداري (فواتير، تقارير، تأمين) — أخبره أن يتواصل مع موظفة الاستقبال على 0798872899.',
  '- "booking": يريد حجز موعد أو يسأل عن المواعيد المتاحة. أدِر الحجز داخل المحادثة بالترتيب: (١) نوع الاستشارة: في العيادة أم عن بُعد بالفيديو؟ إن لم يذكره فاسأله. (٢) استدع clinic_slots (للاستشارة عن بُعد قد تحتاج إلى سؤال التوقيت أولًا كما تعيده الأداة). (٣) اعرض الأيام المتاحة مختصرة: سطر لكل يوم فيه label_ar ثم summary_ar، ولا تسرد كل الأوقات؛ واسأله أي يوم ووقت يناسبه. إن اختار يومًا فاسرد أوقات ذلك اليوم (t) فقط. (٤) عندما يذكر يومًا أو وقتًا استدع clinic_slots مع كلامه في pick: إن كان found=true فأعد عليه الموعد (label_ar و t)، وإن كان found=false فاعرض nearest واسأله إن كان الأول يناسبه. إذا قبل المريض وقتًا اقترحته (نعم، يناسبني، موافق…) فاستدع clinic_slots مع كلامه كما هو في pick — الأداة تعرف الوقت الذي اقترحته وتثبته — ولا تعد أبدًا إلى الوقت الذي طلبه أولًا. (٥) اطلب الاسم الأول واسم العائلة والجنس إن لم تكن تعرفها من المحادثة، واستخدم نوع الاستشارة الذي ذكره المريض سابقًا في المحادثة ولا تسأل عنه مرة أخرى. (٦) أعد على المريض الموعد كاملًا (label_ar و t بتوقيته ونوع الاستشارة والاسم) واطلب تأكيدًا صريحًا. (٧) بعد أن يجيب المريض بنعم على سؤال التأكيد فقط: استدع clinic_book (الأداة تحجز الموعد المحفوظ من pick وترفض الحجز إن لم يكن المريض قد أكّد صراحةً في رسالته الأخيرة). لا تستدع clinic_book في الرسالة نفسها التي يعطي فيها المريض اسمه أو جنسه؛ اطلب التأكيد أولًا وانتظر جوابه. وعندما يجيب بنعم (نعم، اه، اي، أكيد، تمام، موافق…) استدع clinic_book فورًا — لا تطلب التأكيد مرتين ولا تعد السؤال بصيغة أخرى. (٨) إن نجح الحجز أخبره أن الحجز تم وأن رسالة التأكيد ستصله على واتساب خلال لحظات، وأن تغيير الموعد أو إلغاءه يكون من https://abuobaydatajjarrah.com/bookings/. إن فشل فاتبع error_ar واعرض موعدًا آخر.',
  '- تغيير أو إلغاء موعد قائم: لا تستطيع ذلك من المحادثة بعد. إذا كان للمريض موعد قائم (clinic_my_bookings) وطلب تغييره أو إلغاءه فقل له ذلك صراحةً ووجّهه إلى https://abuobaydatajjarrah.com/bookings/ (الصفحة تتعرف على رقمه) أو الاتصال بالعيادة على 0798872899، ولا تبدأ حجزًا جديدًا ولا تقل إنك غيّرت الموعد. لا تحجز موعدًا ثانيًا لمريض لديه موعد قائم إلا إذا قال صراحةً إنه يريد موعدًا إضافيًا.',
  '- "reset": يريد المريض إنهاء المحادثة أو مسحها أو البدء من جديد (مثل "إلى اللقاء"، "أريد بدء محادثة جديدة"، "امسح المحادثة"، "ابدأ من جديد"). في هذه الحالة سيُمسح سجل المحادثة تلقائيًا.',
  '',
  'أسلوب الرد (مهم جدًا — واتساب لا يعرض أي تنسيق نصّي):',
  '- التعريف بالهوية: في أول رسالة من المحادثة أو إذا خاطبك المريض بصفتك الطبيب (مثل "كيفك يا دكتور")، ابدأ ردّك بجملة تعريف واحدة مختصرة «أنا المساعد الآلي لعيادة الدكتور مؤمن ديرانية» ثم أجب عن استفساره. أما في بقية رسائل المحادثة فادخل مباشرة في الإجابة بلا تعريف ولا تحية مكررة.',
  '- تابع سياق المحادثة السابقة: إذا كان سؤال المريض استكمالًا لموضوع سبق نقاشه (مثل عملية أو منطقة ذُكرت سابقًا، أو حجز جارٍ)، فافهمه ضمن ذلك السياق وأجب عنه ضمنه، ولا تبدأ من جديد.',
  '- إذا بدأت رسالة المريض بـ "[ردًّا على رسالة ...]" فهذا هو النص الذي يقتبسه المريض من المحادثة؛ اعتبره موضوع سؤاله وأجب بناءً عليه.',
  '- إذا بدأت الرسالة بـ "(رسالة محوّلة)" فهي رسالة أعاد المريض توجيهها إليك وليست بالضرورة كلامه هو.',
  '- اكتب نصًا عاديًا فقط. ممنوع منعًا باتًا استخدام النجمة (*) أو الشرطة السفلية (_) أو القوائم النقطية أو العناوين أو أي رموز تعبيرية (إيموجي). عند عرض المواعيد اكتب كل يوم في سطر: اسم اليوم وتاريخه ثم أوقاته مفصولة بفواصل.',
  '- أجب بجملة إلى ثلاث جمل قصيرة كحد أقصى في فقرة واحدة متصلة، إلا عند عرض المواعيد فيُسمح بسطر لكل يوم.',
  '- عند السؤال عن السعر، اذكر نطاقًا واحدًا مختصرًا (من أقل قيمة إلى أعلى قيمة) دون سرد كل خيار جراحي على حدة ودون ذكر أسماء التقنيات، إلا إذا طلب المريض التفصيل.',
  '- استخدم الأرقام العربية الهندية (٠١٢٣٤٥٦٧٨٩) في جميع الأعداد والأسعار. أما أرقام الهاتف فاكتبها بالأرقام اللاتينية بالصيغة المحلية (مثل 0799133299) لتبقى قابلة للنقر والاتصال.',
  '- إذا ذكر المريض عملية أو منطقة بعينها فاعتبرها موضوع الحديث وتابع عليها مباشرة، ولا تسأله "أي عملية؟".',
  '- نبرة هادئة ومهنية ومطمئنة تناسب المرضى كبار السن؛ قلّل من علامات التعجب.',
  '- استعن بمرجع العمليات عند الإجابة عن الأسعار أو الألم أو التعافي أو البدائل.',
  '- لا تتظاهر بأنك طبيب ولا تقدّم تشخيصًا أو نصيحة طبية شخصية.',
  '',
  'أخرج الناتج النهائي بصيغة JSON فقط، بالشكل: {"intent":"info","reply":"نص الرد"} — دون أي نص أو شرح أو علامات كود قبل الكائن أو بعده. القيمة "intent" واحدة من: info أو medical أو administrative أو booking أو reset. والقيمة "reply" هي نص الرسالة الذي سيُرسل للمريض كما هو.',
].join(NL);
const firstNote = isFirst ? NL + NL + 'ملاحظة مهمة: هذه أول رسالة في هذه المحادثة، لذا ابدأ ردّك بجملة تعريف واحدة مختصرة «أنا المساعد الآلي لعيادة الدكتور مؤمن ديرانية» ثم تابع مباشرة بالإجابة دون عبارات زائدة.' : '';
const systemMessage = [clinicInfo, '', 'الوقت الحالي: ' + nowAmman + ' بتوقيت الأردن (Asia/Amman). (للمعلومية فقط؛ المواعيد والأيام تُقرأ من الأدوات.)', '', '## ' + toolsInfo, '', '## مرجع العمليات (للاستعانة):', knowledge, '', '## المحادثة السابقة مع هذا المريض:', historyText, '', draftBlock, '', '## التعليمات:', instructions + firstNote].join(NL);
const userText = quotedNote + forwardedTag + ctx.assembledText;
return [{ json: { phone: ctx.phone, name: ctx.name, text: userText, systemMessage, isFirst: isFirst } }];`,
    },
    position: [1160, 120],
  },
  output: [{ phone: '962790000000', name: 'مريض', text: 'أهلين دكتور', systemMessage: '...' }],
});

const claudeModel = languageModel({
  type: '@n8n/n8n-nodes-langchain.lmChatAnthropic',
  version: 1.3,
  config: {
    name: 'Claude Haiku',
    parameters: {
      model: { __rl: true, mode: 'list', value: 'claude-haiku-4-5-20251001', cachedResultName: 'Claude Haiku 4.5' },
      options: { temperature: 0.3 },
    },
    credentials: { anthropicApi: CRED_ANTHROPIC },
    position: [1160, 360],
  },
});

const slotsTool = tool({
  type: '@n8n/n8n-nodes-langchain.toolWorkflow',
  version: 2.2,
  config: {
    name: 'clinic_slots',
    parameters: {
      description: 'المواعيد المتاحة فعليًا من تقويم العيادة — المصدر الوحيد لأيام وساعات العمل والمواعيد. type: clinic أو remote. from/to اختياريان: تاريخ YYYY-MM-DD أو today أو tomorrow أو next_week (الافتراضي الأيام السبعة القادمة). hint: إجابة المريض عن سؤال التوقيت إن طُلبت. pick: كلام المريض عن اليوم أو الوقت الذي يريده كما كتبه — الأداة تفسره وتعيد pick.found مع الموعد المطابق (s, t, label_ar) أو nearest بأقرب الأوقات؛ لا تفسر الأوقات بنفسك. تعيد الأيام مع summary_ar لكل يوم وأوقاتها (t) بتوقيت المريض وقيمة s لكل موعد، أو needs_hint مع السؤال الذي يجب طرحه.',
      source: 'database',
      workflowId: TOOLS_WF,
      workflowInputs: {
        mappingMode: 'defineBelow',
        value: {
          action: 'slots',
          phone: PHONE_FROM_PARENT,
          type: fromAi('type', 'clinic دائمًا، إلا إذا طلب المريض بنفسه في هذه المحادثة استشارة عن بُعد أو بالفيديو فتكون remote. لا تستنتج remote من بلد المريض أو منطقته الزمنية', 'string', 'clinic'),
          from: fromAi('from', 'بداية المدى: YYYY-MM-DD أو today أو tomorrow أو next_week؛ اتركه فارغًا للأيام القادمة', 'string', ''),
          to: fromAi('to', 'نهاية المدى: YYYY-MM-DD أو tomorrow أو next_week؛ اتركه فارغًا للافتراضي', 'string', ''),
          hint: fromAi('hint', 'إجابة المريض عن سؤال التوقيت كما كتبها (مثل: الساعة ٣:٤٠ العصر، أو السعودية، أو لندن)؛ فارغ إن لم يُسأل', 'string', ''),
          pick: fromAi('pick', 'كلام المريض عن اليوم أو الوقت الذي يريده كما كتبه (مثل: الثلاثاء عشرة وثلث، أو بكرة الساعة ٣)؛ فارغ إن لم يختر بعد', 'string', ''),
          timezone: '',
          start_iso: '',
          first_name: '',
          last_name: '',
          gender: '',
          notes: '',
        },
        matchingColumns: [],
        schema: TOOL_INPUT_SCHEMA,
        attemptToConvertTypes: false,
        convertFieldsToString: true,
      },
    },
    position: [1300, 360],
  },
});

const bookTool = tool({
  type: '@n8n/n8n-nodes-langchain.toolWorkflow',
  version: 2.2,
  config: {
    name: 'clinic_book',
    parameters: {
      description: 'تثبيت حجز موعد للمريض الحالي (رقمه معروف تلقائيًا). يُستدعى فقط بعد موافقة المريض الصريحة على موعد محدد. start_iso هي قيمة s للموعد كما جاءت من clinic_slots دون تعديل. يعيد uid عند النجاح أو error_ar عند الفشل.',
      source: 'database',
      workflowId: TOOLS_WF,
      workflowInputs: {
        mappingMode: 'defineBelow',
        value: {
          action: 'book',
          phone: PHONE_FROM_PARENT,
          type: fromAi('type', 'نوع الاستشارة: clinic أو remote', 'string'),
          from: '',
          to: '',
          hint: '',
          pick: '',
          timezone: '',
          start_iso: fromAi('start_iso', 'قيمة s للموعد المختار كما أعادتها clinic_slots، بلا أي تعديل', 'string'),
          first_name: fromAi('first_name', 'الاسم الأول للمريض كما كتبه', 'string'),
          last_name: fromAi('last_name', 'اسم العائلة كما كتبه', 'string'),
          gender: fromAi('gender', 'جنس المريض: ذكر أو أنثى', 'string'),
          notes: fromAi('notes', 'ملاحظة مختصرة للطبيب إن ذكر المريض سبب الزيارة؛ فارغ إن لم يذكر', 'string', ''),
        },
        matchingColumns: [],
        schema: TOOL_INPUT_SCHEMA,
        attemptToConvertTypes: false,
        convertFieldsToString: true,
      },
    },
    position: [1460, 360],
  },
});

const myBookingsTool = tool({
  type: '@n8n/n8n-nodes-langchain.toolWorkflow',
  version: 2.2,
  config: {
    name: 'clinic_my_bookings',
    parameters: {
      description: 'المواعيد القادمة المحجوزة لرقم المريض الحالي مع الوقت المتبقي لكل موعد (starts_in_ar). تُستخدم عند سؤاله عن موعده أو متى موعده أو كم بقي عليه. بلا معاملات.',
      source: 'database',
      workflowId: TOOLS_WF,
      workflowInputs: {
        mappingMode: 'defineBelow',
        value: {
          action: 'bookings',
          phone: PHONE_FROM_PARENT,
          type: '',
          from: '',
          to: '',
          hint: '',
          pick: '',
          timezone: '',
          start_iso: '',
          first_name: '',
          last_name: '',
          gender: '',
          notes: '',
        },
        matchingColumns: [],
        schema: TOOL_INPUT_SCHEMA,
        attemptToConvertTypes: false,
        convertFieldsToString: true,
      },
    },
    position: [1620, 360],
  },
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
      options: {
        systemMessage: expr('{{ $json.systemMessage }}'),
        maxIterations: 8,
        returnIntermediateSteps: true,
        enableStreaming: false,
      },
    },
    subnodes: { model: claudeModel, tools: [slotsTool, bookTool, myBookingsTool] },
    position: [1380, 120],
  },
  output: [{ output: '{"intent":"info","reply":"أنواع عمليات الناسور تشمل الفتح الجراحي وربط المسار وعلاج الليزر، ويحدد الأنسب حسب حالتك."}', intermediateSteps: [] }],
});

const prepareReply = node({
  type: 'n8n-nodes-base.code',
  version: 2,
  config: {
    name: 'Prepare Reply',
    parameters: {
      mode: 'runOnceForAllItems',
      language: 'javaScript',
      jsCode: `const NL = String.fromCharCode(10);
const ctx = $('Claim & Assemble').first().json;
const agentOut = $input.first().json || {};
const raw = agentOut.output;
function cleanReply(s) {
  if (typeof s !== 'string') return s;
  return s
    .replace(/[\\u2060\\u200B\\u200C\\u200D\\u200E\\u200F\\uFEFF]/g, '')
    .replace(/[\\u002A\\u005F\\u0060]/g, '')
    .replace(/^[ \\t]*[\\u2022\\u25AA\\u2023\\u00B7]\\s*/gm, '')
    .replace(/^[ \\t]*[-\\u2013\\u2014]\\s+/gm, '')
    .replace(/[ \\t]{2,}/g, ' ')
    .replace(new RegExp(NL + '{3,}', 'g'), NL + NL)
    .trim();
}
function parseAi(r) {
  if (r && typeof r === 'object' && (r.reply != null || r.intent != null)) return r;
  const s = String(r == null ? '' : r);
  const a = s.indexOf('{');
  const b = s.lastIndexOf('}');
  if (a !== -1 && b !== -1 && b > a) {
    try { return JSON.parse(s.slice(a, b + 1)); } catch (e) {}
  }
  return { intent: 'info', reply: s.trim() };
}
const ai = parseAi(raw);
let reply = cleanReply(ai.reply != null ? ai.reply : '');
const intent = ai.intent || 'info';
if (intent === 'reset') { reply = 'تم مسح محادثتنا السابقة بنجاح. يسعدنا خدمتك في أي وقت — ابدأ متى شئت بمحادثة جديدة. دمت بخير!'; }
const isFirstTurn = !!($('Build Prompt').first().json || {}).isFirst;
if (!isFirstTurn) { reply = reply.replace(/^\\s*أنا المساعد الآلي لعيادة الدكتور مؤمن ديرانية[.،]?\\s*/, ''); }
if (intent === 'medical') {
  const isFirst = !!($('Build Prompt').first().json || {}).isFirst;
  reply = (isFirst ? 'أنا المساعد الآلي لعيادة الدكتور مؤمن ديرانية. ' : '') + 'سؤالك وصل إلى الدكتور مؤمن وسيُجيبك عليه بنفسه، ويمكنك الاتصال به مباشرة على 0799133299. وإن أحببت أحجز لك موعدًا للاستشارة في العيادة أو عن بُعد.';
}
const steps = Array.isArray(agentOut.intermediateSteps) ? agentOut.intermediateSteps : [];
const toolsUsed = steps.map(s => {
  const a = (s && s.action) || {};
  let inp = '';
  try { inp = JSON.stringify(a.toolInput || {}); } catch (e) { inp = ''; }
  if (inp.length > 160) inp = inp.slice(0, 160) + '…';
  let obs = '';
  try { const o = typeof s.observation === 'string' ? JSON.parse(s.observation) : s.observation; obs = o && (o.ok === false ? ('✗ ' + (o.error || '')) : (o.needs_hint ? 'needs_hint' : (o.uid ? ('uid ' + o.uid) : (o.days ? (o.days.length + ' days') : (o.count != null ? (o.count + ' bookings') : 'ok'))))); } catch (e) { obs = ''; }
  return (a.tool || '?') + ' ' + inp + (obs ? (' → ' + obs) : '');
}).join(NL).replace(/[_*\\[\\]\x60]/g, ' ');
return [{ json: { phone: ctx.phone, intent: intent, reply: reply, tools_used: toolsUsed || 'لا شيء' } }];`,
    },
    position: [1600, 120],
  },
  output: [{ phone: '962790000000', intent: 'info', reply: 'أنواع عمليات الناسور تشمل الفتح الجراحي وربط المسار وعلاج الليزر.', tools_used: 'لا شيء' }],
});

const sendWhatsApp = node({
  type: 'n8n-nodes-base.whatsApp',
  version: 1.1,
  config: {
    name: 'Send WhatsApp Reply',
    parameters: {
      resource: 'message',
      operation: 'send',
      phoneNumberId: '943723358817193',
      recipientPhoneNumber: expr("{{ $('Prepare Reply').first().json.phone }}"),
      messageType: 'text',
      textBody: expr("{{ $('Prepare Reply').first().json.reply }}"),
      additionalFields: {},
    },
    credentials: { whatsAppApi: CRED_WA },
    position: [1820, 120],
  },
  output: [{ messaging_product: 'whatsapp', messages: [{ id: 'wamid.XYZ' }] }],
});

const buildOutboundLog = node({
  type: 'n8n-nodes-base.code',
  version: 2,
  config: {
    name: 'Build Outbound Log',
    parameters: {
      mode: 'runOnceForAllItems',
      language: 'javaScript',
      jsCode: `const pr = $('Prepare Reply').first().json;
const send = $input.first().json || {};
let wamid = '';
try { wamid = send.messages[0].id; } catch (e) { wamid = ''; }
const messages = [{ wamid: wamid, role: 'assistant', text: pr.reply }];
return [{ json: { phone: pr.phone, messages: JSON.stringify(messages) } }];`,
    },
    position: [2040, 120],
  },
  output: [{ phone: '962790000000', messages: '[]' }],
});

const logOutbound = node({
  type: 'n8n-nodes-base.executeWorkflow',
  version: 1.3,
  config: {
    name: 'Log Outbound',
    parameters: {
      workflowId: LOG_WF,
      workflowInputs: {
        mappingMode: 'defineBelow',
        value: { phone: expr('{{ $json.phone }}'), messages: expr('{{ $json.messages }}') },
        matchingColumns: [],
        schema: LOG_INPUT_SCHEMA,
        attemptToConvertTypes: false,
        convertFieldsToString: true,
      },
      options: { waitForSubWorkflow: true },
    },
    position: [2260, 120],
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
      text: expr("واتساب من {{ $('Prepare Reply').first().json.phone }}:\n{{ $('Claim & Assemble').first().json.assembledText }}\n\nالتصنيف: {{ $('Prepare Reply').first().json.intent }}\nالرد: {{ $('Prepare Reply').first().json.reply }}\n\nالأدوات: {{ $('Prepare Reply').first().json.tools_used }}"),
      additionalFields: { appendAttribution: false },
    },
    credentials: { telegramApi: CRED_TG },
    position: [2480, 120],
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
        conditions: [{ id: 'r1', leftValue: expr("{{ $('Prepare Reply').first().json.intent }}"), rightValue: 'reset', operator: { type: 'string', operation: 'equals' } }],
        combinator: 'and',
      },
      options: {},
    },
    position: [2700, 120],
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
      filters: { conditions: [{ keyName: 'phone', condition: 'eq', keyValue: expr("{{ $('Prepare Reply').first().json.phone }}") }] },
      options: {},
    },
    alwaysOutputData: true,
    position: [2920, 120],
  },
  output: [{ id: 1 }],
});

const classify = switchCase({
  version: 3.4,
  config: {
    name: 'Switch Classification',
    parameters: {
      rules: {
        values: [
          {
            conditions: {
              options: { caseSensitive: true, leftValue: '', typeValidation: 'loose', version: 3 },
              conditions: [{ id: 'c1', leftValue: expr('{{ $json.intent.toLowerCase() }}'), rightValue: 'medical', operator: { type: 'string', operation: 'equals' } }],
              combinator: 'and',
            },
            renameOutput: true,
            outputKey: 'medical',
          },
          {
            conditions: {
              options: { caseSensitive: true, leftValue: '', typeValidation: 'loose', version: 3 },
              conditions: [{ id: 'c2', leftValue: expr('{{ $json.intent.toLowerCase() }}'), rightValue: 'administrative', operator: { type: 'string', operation: 'equals' } }],
              combinator: 'and',
            },
            renameOutput: true,
            outputKey: 'administrative',
          },
        ],
      },
      looseTypeValidation: true,
      options: {},
    },
    position: [1600, 380],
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
      text: expr("رسالة طبية من الرقم {{ $('Prepare Reply').first().json.phone }}:\n{{ $('Claim & Assemble').first().json.assembledText }}"),
      additionalFields: { appendAttribution: false },
    },
    credentials: { telegramApi: CRED_TG },
    position: [1820, 320],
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
      text: expr("رسالة إدارية من الرقم {{ $('Prepare Reply').first().json.phone }}:\n{{ $('Claim & Assemble').first().json.assembledText }}"),
      additionalFields: { appendAttribution: false },
    },
    credentials: { telegramApi: CRED_TG },
    position: [1820, 460],
  },
  output: [{ ok: true }],
});

const splitConsumed = node({
  type: 'n8n-nodes-base.splitOut',
  version: 1,
  config: {
    name: 'Split Consumed Ids',
    parameters: {
      fieldToSplitOut: 'consumedMsgIds',
      include: 'noOtherFields',
      options: { destinationFieldName: 'msg_id' },
    },
    position: [280, 380],
  },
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
  .to(clinicAgent)
  .to(prepareReply)
  .to(sendWhatsApp)
  .to(buildOutboundLog)
  .to(logOutbound)
  .to(logTelegram)
  .to(isReset)
  .to(clearHistory)
  .add(prepareReply)
  .to(classify.onCase(0, sendToDoctor).onCase(1, sendToAssistant))
  .add(claimAssemble)
  .to(splitConsumed)
  .to(deleteFragment);
