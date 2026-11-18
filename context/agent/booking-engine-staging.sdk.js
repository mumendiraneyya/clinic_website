import { workflow, node, trigger, newCredential, switchCase, expr } from '@n8n/workflow-sdk';

// Dads Clinic-Booking Tools — the sub-workflow behind the WhatsApp assistant's three tools
// (clinic_slots, clinic_book, clinic_my_bookings). One workflow, routed by `action`, so the
// deterministic logic (time zone, dates, request bodies) lives in one place. The model never
// does date/time arithmetic: times travel only as values this workflow produced.
//
// Inputs (all strings; the caller fixes `action` and `phone`, the model fills the rest):
//   action    slots | book | bookings
//   phone     the WhatsApp sender's digits (verified by nature) — never AI-filled
//   type      clinic | remote            (default clinic)
//   from, to  YYYY-MM-DD or today|tomorrow|this_week|next_week, in the patient's zone
//   pick      free text naming the patient's chosen day and/or time (e.g. الثلاثاء عشرة وثلث) — resolved here (slots)
//   hint      free text answering "what time is it where you are?" / a place / "like Amman"
//   timezone  an IANA zone if the model knows one (optional)
//   start_iso the chosen slot's `s` value, verbatim from a slots result   (book)
//   first_name, last_name, gender (ذكر|أنثى), notes                        (book)
//   trusted   'yes' when the caller is the conversation's state machine (deterministic code): the model-era
//             gates on book (draft + explicit yes) are skipped; start_iso is used as given
//   uid       the patient's existing booking uid                                 (cancel, reschedule)
//
// A booking made here takes the website's exact path: the JWT {phone} is minted with the same
// credential the site uses, Cal.com posts BOOKING_REQUESTED, Autoconfirm checks the token against
// attendeePhoneNumber and confirms, Cal.com emits BOOKING_CREATED, the notifications hub and the
// reminders run unchanged. metadata.source=whatsapp is carried for the record only.

const HIST_TABLE = { __rl: true, mode: 'list', value: 'gsAdL9PoCUSCk2aG', cachedResultName: 'chat_history' };
const CAL_BOOKINGS_VERSION = '2024-08-13';
const CAL_SLOTS_VERSION = '2024-09-04';
// the MCP does not auto-bind generic HTTP credentials, so the Cal.com bearer is bound by id (credentials_entity on CT 125)
const CAL_CRED = { id: 'kS5lmFm9lxUmOHxv', name: 'Cal.com API Token' };

const toolsTrigger = trigger({
  type: 'n8n-nodes-base.executeWorkflowTrigger',
  version: 1.1,
  config: {
    name: 'When Executed by Parent',
    parameters: {
      inputSource: 'workflowInputs',
      workflowInputs: {
        values: [
          { name: 'action', type: 'string' },
          { name: 'phone', type: 'string' },
          { name: 'type', type: 'string' },
          { name: 'from', type: 'string' },
          { name: 'to', type: 'string' },
          { name: 'hint', type: 'string' },
          { name: 'pick', type: 'string' },
          { name: 'timezone', type: 'string' },
          { name: 'start_iso', type: 'string' },
          { name: 'first_name', type: 'string' },
          { name: 'last_name', type: 'string' },
          { name: 'gender', type: 'string' },
          { name: 'notes', type: 'string' },
          { name: 'trusted', type: 'string' },
          { name: 'uid', type: 'string' },
        ],
      },
    },
    position: [-1100, 200],
  },
  output: [{ action: "slots", phone: "966500000000", type: "remote", from: "tomorrow", to: "", hint: "", pick: "", timezone: "", start_iso: "", first_name: "", last_name: "", gender: "", notes: "" }],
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
      filters: { conditions: [{ keyName: 'phone', condition: 'eq', keyValue: expr("{{ $('When Executed by Parent').first().json.phone }}") }] },
      returnAll: false,
      limit: 1,
    },
    alwaysOutputData: true,
    position: [-880, 200],
  },
  output: [{ phone: "966500000000", history: "[]" }],
});

const prepare = node({
  type: 'n8n-nodes-base.code',
  version: 2,
  config: {
    name: 'Prepare',
    parameters: {
      mode: 'runOnceForAllItems',
      language: 'javaScript',
      jsCode: `const inp = $('When Executed by Parent').first().json || {};
const histRow = $('Load History').first().json || {};
const S = (v) => (v == null ? '' : String(v)).trim();
const action = S(inp.action).toLowerCase();
const phone = S(inp.phone).replace(/\\D/g, '');
const typeRaw = S(inp.type).toLowerCase();
const type = (/remote|video|online|بعد|بُعد|فيديو|اونلاين|أونلاين|انترنت|إنترنت/.test(typeRaw)) ? 'remote' : 'clinic';
const EVENT = { clinic: 3916118, remote: 3916404 };
const NOW = new Date();

// ---------- time-zone helpers (deterministic; Intl only) ----------
function validTz(tz) { try { new Intl.DateTimeFormat('en-US', { timeZone: tz }); return true; } catch (e) { return false; } }
function tzOffsetMinutes(tz, date) {
  const dtf = new Intl.DateTimeFormat('en-US', { timeZone: tz, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit' });
  const p = {};
  for (const x of dtf.formatToParts(date)) { if (x.type !== 'literal') p[x.type] = parseInt(x.value, 10); }
  const asUTC = Date.UTC(p.year, p.month - 1, p.day, p.hour % 24, p.minute, p.second);
  return Math.round((asUTC - date.getTime()) / 60000);
}
function localYmd(tz, date) {
  const p = {};
  for (const x of new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(date)) { if (x.type !== 'literal') p[x.type] = x.value; }
  return p.year + '-' + p.month + '-' + p.day;
}
function addDays(ymd, n) { const [y, m, d] = ymd.split('-').map(Number); return new Date(Date.UTC(y, m - 1, d) + n * 86400000).toISOString().slice(0, 10); }
function weekdayIndex(ymd) { const [y, m, d] = ymd.split('-').map(Number); return new Date(Date.UTC(y, m - 1, d)).getUTCDay(); }
function normDigits(s) { return s.replace(/[٠-٩]/g, (d) => String('٠١٢٣٤٥٦٧٨٩'.indexOf(d))).replace(/[۰-۹]/g, (d) => String('۰۱۲۳۴۵۶۷۸۹'.indexOf(d))); }
function normAr(s) { return normDigits(s).replace(/[\\u064B-\\u0652\\u0640]/g, '').replace(/[أإآ]/g, 'ا').replace(/ى/g, 'ي').toLowerCase(); }

const PREFIX = { '962': 'Asia/Amman', '966': 'Asia/Riyadh', '971': 'Asia/Dubai', '965': 'Asia/Kuwait', '974': 'Asia/Qatar', '973': 'Asia/Bahrain', '968': 'Asia/Muscat', '967': 'Asia/Aden', '20': 'Africa/Cairo', '964': 'Asia/Baghdad', '963': 'Asia/Damascus', '961': 'Asia/Beirut', '970': 'Asia/Hebron', '972': 'Asia/Jerusalem', '90': 'Europe/Istanbul', '98': 'Asia/Tehran', '49': 'Europe/Berlin', '31': 'Europe/Amsterdam', '44': 'Europe/London', '33': 'Europe/Paris', '32': 'Europe/Brussels', '34': 'Europe/Madrid', '39': 'Europe/Rome', '46': 'Europe/Stockholm', '47': 'Europe/Oslo', '45': 'Europe/Copenhagen', '48': 'Europe/Warsaw', '43': 'Europe/Vienna', '41': 'Europe/Zurich', '30': 'Europe/Athens', '40': 'Europe/Bucharest', '353': 'Europe/Dublin', '351': 'Europe/Lisbon', '358': 'Europe/Helsinki', '212': 'Africa/Casablanca', '213': 'Africa/Algiers', '216': 'Africa/Tunis', '218': 'Africa/Tripoli', '249': 'Africa/Khartoum', '252': 'Africa/Mogadishu', '92': 'Asia/Karachi', '91': 'Asia/Kolkata', '880': 'Asia/Dhaka', '94': 'Asia/Colombo', '60': 'Asia/Kuala_Lumpur', '65': 'Asia/Singapore', '62': 'Asia/Jakarta', '63': 'Asia/Manila', '66': 'Asia/Bangkok', '84': 'Asia/Ho_Chi_Minh', '81': 'Asia/Tokyo', '82': 'Asia/Seoul', '86': 'Asia/Shanghai', '27': 'Africa/Johannesburg', '254': 'Africa/Nairobi', '251': 'Africa/Addis_Ababa', '234': 'Africa/Lagos', '233': 'Africa/Accra', '55': 'America/Sao_Paulo', '52': 'America/Mexico_City', '54': 'America/Argentina/Buenos_Aires', '57': 'America/Bogota', '56': 'America/Santiago', '51': 'America/Lima', '64': 'Pacific/Auckland' };
const MULTI = { '1': ['America/New_York', 'America/Chicago', 'America/Denver', 'America/Phoenix', 'America/Los_Angeles', 'America/Anchorage', 'Pacific/Honolulu', 'America/Toronto', 'America/Vancouver', 'America/Halifax', 'America/St_Johns'], '7': ['Europe/Moscow', 'Europe/Kaliningrad', 'Europe/Samara', 'Asia/Yekaterinburg', 'Asia/Omsk', 'Asia/Novosibirsk', 'Asia/Krasnoyarsk', 'Asia/Irkutsk', 'Asia/Yakutsk', 'Asia/Vladivostok', 'Asia/Almaty'], '61': ['Australia/Sydney', 'Australia/Melbourne', 'Australia/Brisbane', 'Australia/Adelaide', 'Australia/Darwin', 'Australia/Perth', 'Australia/Hobart'] };
const PLACES = [
  [/السعوديه|السعودية|الرياض|جده|جدة|مكه|مكة|المدينه|المدينة|الدمام|الخبر|الطائف|saudi|riyadh|jeddah|mecca|makkah|dammam|ksa/, 'Asia/Riyadh'],
  [/الامارات|الإمارات|دبي|ابوظبي|ابو ظبي|أبوظبي|الشارقه|الشارقة|العين|uae|emirates|dubai|abu dhabi|sharjah/, 'Asia/Dubai'],
  [/الكويت|kuwait/, 'Asia/Kuwait'], [/قطر|الدوحه|الدوحة|qatar|doha/, 'Asia/Qatar'], [/البحرين|المنامه|المنامة|bahrain|manama/, 'Asia/Bahrain'],
  [/سلطنه عمان|سلطنة عمان|مسقط|عُمان|oman|muscat/, 'Asia/Muscat'], [/اليمن|صنعاء|عدن|yemen|sanaa|aden/, 'Asia/Aden'],
  [/الاردن|الأردن|عمان|عمّان|الزرقاء|اربد|إربد|العقبه|العقبة|السلط|مادبا|jordan|amman|zarqa|irbid|aqaba/, 'Asia/Amman'],
  [/مصر|القاهره|القاهرة|الاسكندريه|الإسكندرية|الجيزه|الجيزة|egypt|cairo|alexandria|giza/, 'Africa/Cairo'],
  [/العراق|بغداد|البصره|البصرة|اربيل|أربيل|الموصل|iraq|baghdad|basra|erbil|mosul/, 'Asia/Baghdad'],
  [/سوريا|سورية|دمشق|حلب|حمص|اللاذقيه|اللاذقية|syria|damascus|aleppo|homs|latakia/, 'Asia/Damascus'],
  [/لبنان|بيروت|طرابلس لبنان|صيدا|lebanon|beirut|saida|sidon/, 'Asia/Beirut'],
  [/فلسطين|غزه|غزة|رام الله|الخليل|نابلس|القدس|palestine|gaza|ramallah|hebron|nablus|jerusalem/, 'Asia/Hebron'],
  [/تركيا|اسطنبول|إسطنبول|انقره|أنقرة|انطاليا|أنطاليا|turkey|türkiye|istanbul|ankara|antalya/, 'Europe/Istanbul'],
  [/ايران|إيران|طهران|iran|tehran/, 'Asia/Tehran'],
  [/المانيا|ألمانيا|برلين|ميونخ|فرانكفورت|هامبورغ|كولن|germany|berlin|munich|frankfurt|hamburg|cologne|koln/, 'Europe/Berlin'],
  [/هولندا|امستردام|أمستردام|روتردام|netherlands|holland|amsterdam|rotterdam|utrecht|almere/, 'Europe/Amsterdam'],
  [/بريطانيا|انجلترا|إنجلترا|لندن|مانشستر|uk|britain|england|london|manchester|birmingham|scotland|ireland|دبلن|dublin/, 'Europe/London'],
  [/فرنسا|باريس|france|paris|marseille|lyon|بلجيكا|بروكسل|belgium|brussels/, 'Europe/Paris'],
  [/اسبانيا|إسبانيا|مدريد|برشلونه|برشلونة|spain|madrid|barcelona|ايطاليا|إيطاليا|روما|ميلانو|italy|rome|milan/, 'Europe/Madrid'],
  [/السويد|ستوكهولم|sweden|stockholm|النرويج|اوسلو|أوسلو|norway|oslo|الدنمارك|كوبنهاغن|denmark|copenhagen|النمسا|فيينا|austria|vienna|سويسرا|زيورخ|switzerland|zurich|بولندا|وارسو|poland|warsaw/, 'Europe/Berlin'],
  [/اليونان|اثينا|أثينا|greece|athens|رومانيا|romania|فنلندا|finland|اوكرانيا|أوكرانيا|كييف|ukraine|kyiv|kiev/, 'Europe/Athens'],
  [/روسيا|موسكو|russia|moscow/, 'Europe/Moscow'],
  [/المغرب|الرباط|الدار البيضاء|كازابلانكا|مراكش|morocco|rabat|casablanca|marrakesh/, 'Africa/Casablanca'],
  [/الجزائر|algeria|algiers|تونس|tunisia|tunis/, 'Africa/Tunis'], [/ليبيا|طرابلس|بنغازي|libya|tripoli|benghazi/, 'Africa/Tripoli'],
  [/السودان|الخرطوم|sudan|khartoum|اثيوبيا|إثيوبيا|اديس|أديس|ethiopia|addis|كينيا|نيروبي|kenya|nairobi|الصومال|somalia/, 'Africa/Nairobi'],
  [/باكستان|كراتشي|لاهور|اسلام اباد|إسلام أباد|pakistan|karachi|lahore|islamabad/, 'Asia/Karachi'],
  [/الهند|دلهي|مومباي|india|delhi|mumbai|bangalore/, 'Asia/Kolkata'], [/بنغلادش|دكا|bangladesh|dhaka/, 'Asia/Dhaka'],
  [/ماليزيا|كوالالمبور|malaysia|kuala lumpur|سنغافوره|سنغافورة|singapore|الفلبين|مانيلا|philippines|manila|الصين|بكين|شنغهاي|china|beijing|shanghai|hong kong|هونغ كونغ/, 'Asia/Singapore'],
  [/اندونيسيا|إندونيسيا|جاكرتا|indonesia|jakarta|تايلند|تايلاند|بانكوك|thailand|bangkok|فيتنام|vietnam/, 'Asia/Bangkok'],
  [/اليابان|طوكيو|japan|tokyo|كوريا|سيول|korea|seoul/, 'Asia/Tokyo'],
  [/استراليا|أستراليا|سيدني|ملبورن|australia|sydney|melbourne|canberra/, 'Australia/Sydney'], [/بيرث|perth/, 'Australia/Perth'], [/بريزبن|brisbane/, 'Australia/Brisbane'],
  [/نيوزيلندا|اوكلاند|أوكلاند|new zealand|auckland/, 'Pacific/Auckland'],
  [/نيويورك|نيوجيرسي|واشنطن|بوسطن|فلوريدا|ميامي|اتلانتا|أتلانتا|new york|new jersey|washington|boston|florida|miami|atlanta|eastern time|est\\b|edt\\b|تورونتو|مونتريال|toronto|montreal|كندا|canada/, 'America/New_York'],
  [/شيكاغو|تكساس|هيوستن|دالاس|مينيسوتا|chicago|texas|houston|dallas|minnesota|central time|cst\\b|cdt\\b/, 'America/Chicago'],
  [/دنفر|كولورادو|اريزونا|أريزونا|فينكس|denver|colorado|arizona|phoenix|utah|mountain time|mst\\b|mdt\\b/, 'America/Denver'],
  [/كاليفورنيا|لوس انجلوس|لوس أنجلوس|سان فرانسيسكو|سياتل|فانكوفر|california|los angeles|san francisco|seattle|vancouver|pacific time|pst\\b|pdt\\b/, 'America/Los_Angeles'],
  [/امريكا|أمريكا|الولايات المتحده|الولايات المتحدة|usa|america|united states/, 'America/New_York'],
  [/البرازيل|ساو باولو|brazil|sao paulo|الارجنتين|الأرجنتين|argentina|buenos aires/, 'America/Sao_Paulo'],
  [/المكسيك|mexico|كولومبيا|بوغوتا|colombia|bogota|بيرو|peru|lima/, 'America/Mexico_City'],
];
const TZ_AR = { 'Asia/Amman': 'توقيت الأردن', 'Asia/Riyadh': 'توقيت السعودية', 'Asia/Dubai': 'توقيت الإمارات', 'Asia/Kuwait': 'توقيت الكويت', 'Asia/Qatar': 'توقيت قطر', 'Asia/Bahrain': 'توقيت البحرين', 'Asia/Muscat': 'توقيت عُمان', 'Asia/Aden': 'توقيت اليمن', 'Africa/Cairo': 'توقيت القاهرة', 'Asia/Baghdad': 'توقيت بغداد', 'Asia/Damascus': 'توقيت دمشق', 'Asia/Beirut': 'توقيت بيروت', 'Asia/Hebron': 'توقيت فلسطين', 'Asia/Jerusalem': 'توقيت القدس', 'Europe/Istanbul': 'توقيت تركيا', 'Asia/Tehran': 'توقيت إيران', 'Europe/Berlin': 'توقيت ألمانيا', 'Europe/Amsterdam': 'توقيت هولندا', 'Europe/London': 'توقيت لندن', 'Europe/Paris': 'توقيت باريس', 'Europe/Madrid': 'توقيت مدريد', 'Europe/Athens': 'توقيت أثينا', 'Europe/Moscow': 'توقيت موسكو', 'Africa/Casablanca': 'توقيت المغرب', 'Africa/Tunis': 'توقيت تونس', 'Africa/Tripoli': 'توقيت ليبيا', 'Africa/Nairobi': 'توقيت شرق أفريقيا', 'Asia/Karachi': 'توقيت باكستان', 'Asia/Kolkata': 'توقيت الهند', 'Asia/Dhaka': 'توقيت بنغلادش', 'Asia/Singapore': 'توقيت سنغافورة', 'Asia/Kuala_Lumpur': 'توقيت ماليزيا', 'Asia/Jakarta': 'توقيت جاكرتا', 'Asia/Bangkok': 'توقيت بانكوك', 'Asia/Tokyo': 'توقيت اليابان', 'Asia/Seoul': 'توقيت كوريا', 'Asia/Shanghai': 'توقيت الصين', 'Australia/Sydney': 'توقيت سيدني', 'Australia/Perth': 'توقيت بيرث', 'Australia/Brisbane': 'توقيت بريزبن', 'Pacific/Auckland': 'توقيت نيوزيلندا', 'America/New_York': 'توقيت نيويورك (شرق أمريكا)', 'America/Chicago': 'توقيت شيكاغو (وسط أمريكا)', 'America/Denver': 'توقيت دنفر (جبال أمريكا)', 'America/Los_Angeles': 'توقيت لوس أنجلوس (غرب أمريكا)', 'America/Toronto': 'توقيت تورونتو', 'America/Sao_Paulo': 'توقيت البرازيل', 'America/Mexico_City': 'توقيت المكسيك' };
const REP_BY_OFFSET = { '-600': 'Pacific/Honolulu', '-540': 'America/Anchorage', '-480': 'America/Los_Angeles', '-420': 'America/Denver', '-360': 'America/Chicago', '-300': 'America/New_York', '-240': 'America/Halifax', '-210': 'America/St_Johns', '-180': 'America/Sao_Paulo', '0': 'Europe/London', '60': 'Europe/Berlin', '120': 'Africa/Cairo', '180': 'Asia/Riyadh', '210': 'Asia/Tehran', '240': 'Asia/Dubai', '270': 'Asia/Kabul', '300': 'Asia/Karachi', '330': 'Asia/Kolkata', '345': 'Asia/Kathmandu', '360': 'Asia/Dhaka', '420': 'Asia/Bangkok', '480': 'Asia/Singapore', '540': 'Asia/Tokyo', '570': 'Australia/Adelaide', '600': 'Australia/Sydney', '660': 'Pacific/Noumea', '720': 'Pacific/Auckland', '780': 'Pacific/Auckland' };

function prefixZone(ph) {
  for (const len of [3, 2, 1]) { const p = ph.slice(0, len); if (PREFIX[p]) return { zone: PREFIX[p], multi: null, prefix: p }; if (MULTI[p]) return { zone: null, multi: MULTI[p], prefix: p }; }
  return { zone: null, multi: null, prefix: '' };
}
function zoneName(tz) { if (TZ_AR[tz]) return TZ_AR[tz]; try { const parts = new Intl.DateTimeFormat('ar-u-nu-arab', { timeZone: tz, timeZoneName: 'long' }).formatToParts(NOW); const n = parts.find((x) => x.type === 'timeZoneName'); return n ? n.value : tz; } catch (e) { return tz; } }
function zoneForOffset(off, candidates) {
  const list = (candidates || []).filter(validTz);
  for (const z of list) { if (tzOffsetMinutes(z, NOW) === off) return z; }
  if (REP_BY_OFFSET[String(off)]) return REP_BY_OFFSET[String(off)];
  let best = null, bestD = 1e9;
  for (const [k, z] of Object.entries(REP_BY_OFFSET)) { const d = Math.abs(Number(k) - off); if (d < bestD) { bestD = d; best = z; } }
  return best;
}
function parseOffset(h) {
  const m = normDigits(h).match(/(?:gmt|utc|غرينتش|جرينتش|غرينيتش)\\s*([+\\-−])\\s*(\\d{1,2})(?:[:.]?(\\d{2}))?/i);
  if (!m) return null;
  const sign = m[1] === '+' ? 1 : -1; const hh = Number(m[2]); const mm = m[3] ? Number(m[3]) : 0;
  if (hh > 14) return null; return sign * (hh * 60 + mm);
}
const HOUR_WORDS = [[/اثنا عشر|اثناعشر|اطناعش|اتناعش|طناعش|twelve/, 12], [/احد عشر|احدعشر|حداعش|حدعش|eleven/, 11], [/عشره|عشرة|ten\\b/, 10], [/تسعه|تسعة|nine/, 9], [/ثمانيه|ثمانية|تمانيه|تمانية|eight/, 8], [/سبعه|سبعة|seven/, 7], [/سته|ستة|six/, 6], [/خمسه|خمسة|five/, 5], [/اربعه|اربعة|four/, 4], [/ثلاثه|ثلاثة|تلاته|تلاتة|three/, 3], [/ثنتين|اثنتين|(^|\\s)اثنين|(^|\\s)اتنين|two\\b/, 2], [/واحده|واحدة|وحده|وحدة|one\\b/, 1]];
function parseClock(h) {
  let s = normAr(h);
  if (!/\\d/.test(s)) { for (const [re, n] of HOUR_WORDS) { if (re.test(s)) { s = s.replace(re, ' ' + String(n) + ' '); break; } } }
  const m = s.match(/(\\d{1,2})(?:[:.](\\d{2}))?/);
  if (!m) return null;
  let hour = Number(m[1]); let min = m[2] != null ? Number(m[2]) : 0;
  if (/ونص|و نص|ونصف|و نصف|half/.test(s)) min = 30;
  else if (/الا ربع|إلا ربع|quarter to/.test(s)) { min = 45; hour -= 1; }
  else if (/وربع|و ربع|quarter past/.test(s)) min = 15;
  else if (/الا ثلث|إلا ثلث|الا عشرين|إلا عشرين/.test(s)) { min = 40; hour -= 1; }
  else if (/الا عشر|إلا عشر/.test(s)) { min = 50; hour -= 1; }
  else if (/الا خمس|إلا خمس/.test(s)) { min = 55; hour -= 1; }
  else if (/وثلث|و ثلث|وعشرين|و عشرين/.test(s)) min = 20;
  else if (/واربعين|و اربعين|وأربعين/.test(s)) min = 40;
  else if (/وخمسه واربعين|وخمسة وأربعين|و خمسه و اربعين/.test(s)) min = 45;
  else if (/وعشره|و عشره|وعشرة/.test(s)) min = 10;
  else if (/وخمسه|و خمسه|وخمسة/.test(s)) min = 5;
  if (hour < 0) hour += 12;
  if (hour > 23 || min > 59) return null;
  const pm = /\\bpm\\b|مساء|عصر|العصر|ظهر|الظهر|ليل|الليل|المغرب|العشاء|بعد الظهر/.test(s);
  const am = /\\bam\\b|صباح|الصبح|الفجر|بكير/.test(s) || /(^|\\s)ص(\\s|$)/.test(s);
  if (hour <= 12) {
    if (pm && hour < 12) return { cands: [hour * 60 + 720 + min] };
    if (am) return { cands: [(hour % 12) * 60 + min] };
    if (/(^|\\s)م(\\s|$)/.test(s) && hour < 12) return { cands: [hour * 60 + 720 + min] };
    return { cands: [hour * 60 + min, ((hour % 12) + 12) * 60 + min] };
  }
  return { cands: [hour * 60 + min] };
}
function roundQuarter(off) { return Math.round(off / 15) * 15; }
function normOff(off) { while (off <= -720) off += 1440; while (off > 840) off -= 1440; return off; }

// stored zone from the chat_history blob (a meta entry written by an earlier slots call)
let history = [];
try { history = JSON.parse(histRow.history || '[]'); } catch (e) { history = []; }
if (!Array.isArray(history)) history = [];
let stored = null, draft = null, proposal = null;
for (const m of history) {
  if (m && m.role === 'meta' && m.wamid === 'meta:timezone') { try { stored = JSON.parse(m.text); } catch (e) { stored = null; } }
  if (m && m.role === 'meta' && m.wamid === 'meta:draft') { try { draft = JSON.parse(m.text); } catch (e) { draft = null; } }
  if (m && m.role === 'meta' && m.wamid === 'meta:proposal') { try { proposal = JSON.parse(m.text); } catch (e) { proposal = null; } }
}

function resolveZone() {
  const pz = prefixZone(phone);
  const explicit = S(inp.timezone);
  const hint = S(inp.hint);
  const hintN = normAr(hint);
  if (hint) {
    if (/نفس|مثل|زي|كما|same|like/.test(hintN) && /الاردن|عمان|jordan|amman|العياده|العيادة|clinic|الدكتور/.test(hintN)) return { zone: 'Asia/Amman', basis: 'same_as_amman' };
    for (const [re, z] of PLACES) { if (re.test(hintN) || re.test(hint.toLowerCase())) return { zone: z, basis: 'place' }; }
    const off = parseOffset(hint);
    if (off != null) return { zone: zoneForOffset(roundQuarter(off), pz.multi || (pz.zone ? [pz.zone] : [])), basis: 'offset' };
    const clk = parseClock(hint);
    if (clk) {
      const utcMin = NOW.getUTCHours() * 60 + NOW.getUTCMinutes();
      const ref = pz.zone ? tzOffsetMinutes(pz.zone, NOW) : 180;
      let best = null, bestD = 1e9;
      for (const c of clk.cands) { const off2 = roundQuarter(normOff(c - utcMin)); const d = Math.abs(off2 - ref); if (d < bestD) { bestD = d; best = off2; } }
      return { zone: zoneForOffset(best, pz.multi || (pz.zone ? [pz.zone] : [])), basis: 'clock' };
    }
    if (validTz(hint)) return { zone: hint, basis: 'iana' };
  }
  if (explicit && validTz(explicit)) return { zone: explicit, basis: 'model' };
  if (stored && stored.timezone && validTz(stored.timezone)) return { zone: stored.timezone, basis: stored.basis || 'stored' };
  if (pz.zone) return { zone: pz.zone, basis: 'prefix' };
  return { zone: null, basis: 'unknown', candidates: pz.multi || [] };
}

let typeEff = type;
if (action === 'book' && draft && draft.type) typeEff = draft.type === 'remote' ? 'remote' : 'clinic';
const out = { action, phone, type: typeEff, event_type_id: EVENT[typeEff], route: 'return', result: null, history_out: '', history_base: JSON.stringify(history), draft: draft };
if (!phone) { out.result = { ok: false, error: 'missing_phone' }; return [{ json: out }]; }

const QUESTION_AR = 'حتى أعرض لك الأوقات بتوقيتك المحلي، كم الساعة عندك الآن تقريبًا؟ (أو اذكر بلدك أو مدينتك إن أحببت)';
let tz = 'Asia/Amman', basis = 'clinic';
if (action === 'book' && draft && draft.timezone && validTz(draft.timezone)) { tz = draft.timezone; basis = 'draft'; }
else if (out.type === 'remote') {
  const r = resolveZone();
  if (!r.zone) {
    out.result = { ok: false, needs_hint: true, question_ar: QUESTION_AR, note_ar: 'اسأل المريض هذا السؤال كما هو، ثم أعد استدعاء clinic_slots مع إجابته في hint.' };
    return [{ json: out }];
  }
  tz = r.zone; basis = r.basis;
}
out.timezone = tz; out.timezone_basis = basis; out.timezone_note_ar = out.type === 'remote' ? ('الأوقات ب' + zoneName(tz) + (basis === 'prefix' ? ' (حسب رمز الدولة في رقمك؛ إن كنت في مكان آخر فأخبرني)' : '')) : ('الأوقات ب' + zoneName('Asia/Amman') + ' (موعد في العيادة)');

// persist a newly learned zone as a meta entry in the blob (kept by the logger when it trims)
if (out.type === 'remote' && (!stored || stored.timezone !== tz) && basis !== 'model') {
  const rest = history.filter((m) => !(m && m.role === 'meta' && m.wamid === 'meta:timezone'));
  rest.push({ wamid: 'meta:timezone', role: 'meta', text: JSON.stringify({ timezone: tz, basis, at: NOW.toISOString() }), ts: NOW.toISOString() });
  out.history_out = JSON.stringify(rest);
}

const WEEKDAYS = [/الاحد|الأحد|sunday|sun\\b/, /الاثنين|الإثنين|الاتنين|monday|mon\\b/, /الثلاثاء|الثلاثا|التلات|tuesday|tue/, /الاربعاء|الأربعاء|الاربعا|wednesday|wed/, /الخميس|thursday|thu/, /الجمعه|الجمعة|friday|fri\\b/, /السبت|saturday|sat\\b/];
function weekdayFromText(sN) { for (let i = 0; i < 7; i++) { if (WEEKDAYS[i].test(sN)) return i; } return -1; }
function nextWeekday(fromYmd, wd) { const cur = weekdayIndex(fromYmd); const d = (wd - cur + 7) % 7; return addDays(fromYmd, d); }
function resolveDate(v, dflt) {
  const s = normAr(S(v));
  const today = localYmd(tz, NOW);
  if (!s) return dflt;
  if (/^\\d{4}-\\d{2}-\\d{2}$/.test(s)) return s;
  if (/today|اليوم|النهارده|هلا|هلأ/.test(s)) return today;
  if (/tomorrow|غد|بكره|بكرا|بكرة/.test(s)) return addDays(today, 1);
  if (/next_week|next week|الاسبوع القادم|الاسبوع الجاي|الاسبوع المقبل|الاسبوع اللي بعده/.test(s)) { const wd = weekdayIndex(today); const daysToSat = (6 - wd + 7) % 7 || 7; return addDays(today, daysToSat); }
  if (/this_week|this week|الاسبوع|هذا الاسبوع/.test(s)) return today;
  const wdx = weekdayFromText(s); if (wdx >= 0) return nextWeekday(today, wdx);
  const dm = s.match(/(\\d{1,2})\\s*[\\/\\-\\.]\\s*(\\d{1,2})/);
  if (dm) { const y = today.slice(0, 4); const cand = y + '-' + String(dm[2]).padStart(2, '0') + '-' + String(dm[1]).padStart(2, '0'); return cand >= today ? cand : (String(Number(y) + 1) + cand.slice(4)); }
  return dflt;
}

if (action === 'slots') {
  const today = localYmd(tz, NOW);
  let from = resolveDate(inp.from, today);
  if (from < today) from = today;
  let to = resolveDate(inp.to, addDays(from, 6));
  if (to < from) to = addDays(from, 6);
  if (addDays(from, 13) < to) to = addDays(from, 13);
  const pickRaw = S(inp.pick);
  if (pickRaw && /^\\d{4}-\\d{2}-\\d{2}T\\d{2}:\\d{2}/.test(pickRaw) && !isNaN(new Date(pickRaw).getTime())) {
    const dIso = new Date(pickRaw);
    out.pick = { raw: pickRaw, iso: dIso.toISOString(), day: localYmd(tz, dIso), minutes: null };
    from = out.pick.day; to = out.pick.day;
  } else if (pickRaw) {
    const pN = normAr(pickRaw);
    const isYes = !/\\d/.test(pN) && weekdayFromText(pN) < 0 && /(^|\\s)(نعم|اي|ايوه|ايوا|اه|آه|اكيد|تمام|موافق|موافقه|اوك|اوكي|ok|yes|صح|ماشي|خلص|ممتاز|يناسبني|مناسب|بناسبني|زين|طيب|هذا|هاد|هاي|نفسه|الاول|الاولي|الثاني|التاني)(\\s|$)/.test(pN);
    if (isYes && proposal && proposal.s) {
      out.pick = { raw: pickRaw, day: proposal.date, minutes: [proposal.min], from_proposal: true };
      from = proposal.date; to = proposal.date;
    } else {
      let day = null;
      const wd = weekdayFromText(pN);
      if (wd >= 0) day = nextWeekday(today, wd);
      else { const rd = resolveDate(pickRaw, null); if (rd) day = rd; }
      let clk = parseClock(pickRaw.replace(/\\d{4}-\\d{2}-\\d{2}/, ''));
      let asap = false;
      // relative times: in an hour / two hours / half an hour; now / asap / earliest
      const relM = pN.match(/بعد\\s*(نص|نصف|ربع|ثلث)?\\s*(ساعه|ساعة|ساعتين|(\\d+)\\s*ساعات?|(\\d+)\\s*دقيق[هة]|شوي|قليل)/);
      if (relM) {
        let mins = 60;
        if (relM[2] === 'ساعتين') mins = 120; else if (relM[3]) mins = Number(relM[3]) * 60; else if (relM[4]) mins = Number(relM[4]); else if (relM[2] === 'شوي' || relM[2] === 'قليل') mins = 30;
        if (relM[1] === 'نص' || relM[1] === 'نصف') mins = relM[2] === 'ساعه' || relM[2] === 'ساعة' ? 30 : mins; if (relM[1] === 'ربع') mins = 15; if (relM[1] === 'ثلث') mins = 20;
        const target = new Date(NOW.getTime() + mins * 60000);
        day = localYmd(tz, target);
        const off = tzOffsetMinutes(tz, target); const localMin = ((target.getUTCHours() * 60 + target.getUTCMinutes() + off) % 1440 + 1440) % 1440;
        clk = { cands: [localMin] };
      } else if (/^(هلا|هلأ|هلق|الان|الآن|حالا|حاليا|فورا|اقرب موعد|أقرب موعد|اقرب وقت|أقرب وقت|اول موعد|أول موعد|اول وقت|first available|asap|now)\\b/.test(pN) || /اقرب (موعد|وقت)|أقرب (موعد|وقت)/.test(pN)) {
        asap = true; if (!day) day = today;
      }
      if (day && !clk && !asap) { from = day; to = day; }
      else { out.pick = { raw: pickRaw, day: day, minutes: clk ? clk.cands : null, asap: asap, relative: !!relM || asap, unparsed: !clk && !asap && !day }; if (day) { from = day; to = day; } }
    }
  }
  out.route = 'slots'; out.start_date = from; out.end_date = to; out.today_local = today;
  return [{ json: out }];
}
if (action === 'bookings') {
  out.route = 'bookings'; out.attendee_email = phone + '@sms.cal.com'; out.after = new Date(NOW.getTime() - 60 * 60000).toISOString();
  return [{ json: out }];
}
if (action === 'book') {
  // HARD GATES (16 Nov 2026, after a test booking leaked into production):
  // 1. only the slot the patient picked through clinic_slots (the stored draft) can be booked — the model's start_iso is not trusted;
  // 2. the patient's latest message must be an explicit yes to an assistant message that asked for confirmation.
  const trusted = S(inp.trusted).toLowerCase() === 'yes';
  if (trusted) {
    const startIsoT = S(inp.start_iso);
    const dT = new Date(startIsoT);
    if (!startIsoT || isNaN(dT.getTime())) { out.result = { ok: false, error: 'invalid_start_iso', error_ar: 'قيمة الموعد غير صالحة.' }; return [{ json: out }]; }
    if (dT.getTime() < NOW.getTime() + 45 * 60000) { out.result = { ok: false, error: 'too_soon', error_ar: 'هذا الموعد قريب جدًا أو مضى.' }; return [{ json: out }]; }
    const firstT = S(inp.first_name), lastT = S(inp.last_name);
    if (!firstT || !lastT) { out.result = { ok: false, error: 'missing_name', error_ar: 'الاسم ناقص.' }; return [{ json: out }]; }
    const gT = normAr(S(inp.gender));
    const genderT = /انثي|انثى|أنثى|female|f$|^f\\b|مرا|سيده|سيدة|بنت|woman|girl/.test(gT) ? 'أنثى' : 'ذكر';
    out.route = 'book';
    out.attendee_email = phone + '@sms.cal.com';
    out.book_body = {
      eventTypeId: EVENT[out.type],
      start: dT.toISOString(),
      attendee: { name: firstT + ' ' + lastT, phoneNumber: '+' + phone, timeZone: tz, language: 'ar' },
      bookingFieldsResponses: { attendeePhoneNumber: '+' + phone, gender: genderT, notes: S(inp.notes) || '' },
      metadata: { source: 'whatsapp' },
    };
    out.booking_display_ar = new Intl.DateTimeFormat('ar-u-nu-arab', { timeZone: tz, weekday: 'long', day: 'numeric', month: 'long', hour: 'numeric', minute: '2-digit', hour12: true }).format(dT);
    return [{ json: out }];
  }
  if (!draft || !draft.s) { out.result = { ok: false, error: 'no_draft', error_ar: 'لا يوجد موعد مختار بعد. استدعِ clinic_slots مع كلام المريض عن اليوم والوقت في pick أولًا، ثم أعد الموعد عليه واطلب تأكيده.' }; return [{ json: out }]; }
  const convo = history.filter((m) => m && m.role !== 'meta');
  let lastUser = null, lastAssistant = null;
  for (let i = convo.length - 1; i >= 0; i--) { const m = convo[i]; if (!lastUser && m.role === 'user') lastUser = m; else if (lastUser && !lastAssistant && m.role === 'assistant') { lastAssistant = m; break; } }
  const uN = normAr(S(lastUser && lastUser.text));
  const aN = normAr(S(lastAssistant && lastAssistant.text));
  const askedConfirm = /تؤكد|تاكيد|تأكيد|يناسبك|موافق|نثبت|اثبت|أثبت|احجز لك|أحجز لك|هل احجز|هل أحجز/.test(aN);
  const saidYes = /(^|\\s|،|,)(نعم|اي|ايوه|ايوا|اه|آه|اكيد|بالتاكيد|تمام|موافق|موافقه|اوك|اوكي|ok|okay|yes|صح|ماشي|اكد|اكدي|اكدوا|ثبت|ثبتوا|احجز|احجزوا|احجزيه|احجزه|خلص|ممتاز|يناسبني|مناسب|زين|طيب)(\\s|،|,|\\.|!|$)/.test(uN) && !/(^|\\s)(لا|مو|ما|ليس|غير|لأ|لاء)(\\s)/.test(uN.slice(0, 12));
  if (!askedConfirm || !saidYes) { out.result = { ok: false, error: 'not_confirmed', error_ar: 'لم يؤكد المريض الموعد صراحةً بعد. أعد عليه الموعد كاملًا (' + (draft.label_ar || '') + ' الساعة ' + (draft.t || '') + ') واسأله: هل تؤكد هذا الموعد؟ ولا تحجز قبل أن يجيب بنعم.' }; return [{ json: out }]; }
  const startIso = draft.s;
  const d = new Date(startIso);
  if (isNaN(d.getTime())) { out.result = { ok: false, error: 'invalid_draft', error_ar: 'الموعد المحفوظ غير صالح؛ استدعِ clinic_slots مع pick من جديد.' }; return [{ json: out }]; }
  if (d.getTime() < NOW.getTime() + 45 * 60000) { out.result = { ok: false, error: 'too_soon', error_ar: 'هذا الموعد قريب جدًا أو مضى؛ اعرض موعدًا آخر من clinic_slots.' }; return [{ json: out }]; }
  const first = S(inp.first_name), last = S(inp.last_name);
  if (!first || !last) { out.result = { ok: false, error: 'missing_name', error_ar: 'اطلب من المريض اسمه الأول واسم عائلته قبل الحجز.' }; return [{ json: out }]; }
  const g = normAr(S(inp.gender));
  const gender = /انثي|انثى|أنثى|female|f$|^f\\b|مرا|سيده|سيدة|بنت|woman|girl/.test(g) ? 'أنثى' : 'ذكر';
  if (!g) { out.result = { ok: false, error: 'missing_gender', error_ar: 'اسأل المريض عن جنسه (ذكر أم أنثى) قبل الحجز؛ يلزم لصياغة رسائل التأكيد.' }; return [{ json: out }]; }
  out.route = 'book';
  out.attendee_email = phone + '@sms.cal.com';
  out.book_body = {
    eventTypeId: EVENT[out.type],
    start: d.toISOString(),
    attendee: { name: first + ' ' + last, phoneNumber: '+' + phone, timeZone: tz, language: 'ar' },
    bookingFieldsResponses: { attendeePhoneNumber: '+' + phone, gender: gender, notes: S(inp.notes) || '' },
    metadata: { source: 'whatsapp' },
  };
  out.booking_display_ar = new Intl.DateTimeFormat('ar-u-nu-arab', { timeZone: tz, weekday: 'long', day: 'numeric', month: 'long', hour: 'numeric', minute: '2-digit', hour12: true }).format(d);
  return [{ json: out }];
}
if (action === 'cancel' || action === 'reschedule') {
  const uid = S(inp.uid);
  if (!uid) { out.result = { ok: false, error: 'missing_uid', error_ar: 'لا يوجد موعد محدد.' }; return [{ json: out }]; }
  out.route = 'manage'; out.manage = action; out.uid = uid; out.attendee_email = phone + '@sms.cal.com';
  if (action === 'reschedule') {
    const startIsoR = S(inp.start_iso); const dR = new Date(startIsoR);
    if (!startIsoR || isNaN(dR.getTime())) { out.result = { ok: false, error: 'invalid_start_iso', error_ar: 'قيمة الموعد الجديد غير صالحة.' }; return [{ json: out }]; }
    if (dR.getTime() < NOW.getTime() + 45 * 60000) { out.result = { ok: false, error: 'too_soon', error_ar: 'هذا الموعد قريب جدًا أو مضى.' }; return [{ json: out }]; }
    out.manage_body = { start: dR.toISOString(), reschedulingReason: 'بطلب من المريض عبر واتساب' };
    out.manage_url = 'https://api.cal.com/v2/bookings/' + uid + '/reschedule';
    out.booking_display_ar = new Intl.DateTimeFormat('ar-u-nu-arab', { timeZone: tz, weekday: 'long', day: 'numeric', month: 'long', hour: 'numeric', minute: '2-digit', hour12: true }).format(dR);
  } else {
    out.manage_body = { cancellationReason: 'بطلب من المريض عبر واتساب' };
    out.manage_url = 'https://api.cal.com/v2/bookings/' + uid + '/cancel';
  }
  return [{ json: out }];
}
out.result = { ok: false, error: 'unknown_action', detail: action };
return [{ json: out }];`,
    },
    position: [-660, 200],
  },
  output: [{ action: "slots", phone: "966500000000", type: "remote", event_type_id: 3916404, route: "slots", result: null, history_out: "", timezone: "Asia/Riyadh", timezone_basis: "prefix", timezone_note_ar: "الأوقات بتوقيت السعودية", start_date: "2026-11-17", end_date: "2026-11-23", today_local: "2026-11-16" }],
});

const routeSwitch = switchCase({
  version: 3.4,
  config: {
    name: 'Route',
    parameters: {
      rules: {
        values: [
          { conditions: { options: { caseSensitive: true, leftValue: '', typeValidation: 'loose', version: 3 }, conditions: [{ id: 'r0', leftValue: expr('{{ $json.route }}'), rightValue: 'return', operator: { type: 'string', operation: 'equals' } }], combinator: 'and' }, renameOutput: true, outputKey: 'return' },
          { conditions: { options: { caseSensitive: true, leftValue: '', typeValidation: 'loose', version: 3 }, conditions: [{ id: 'r1', leftValue: expr('{{ $json.route }}'), rightValue: 'slots', operator: { type: 'string', operation: 'equals' } }], combinator: 'and' }, renameOutput: true, outputKey: 'slots' },
          { conditions: { options: { caseSensitive: true, leftValue: '', typeValidation: 'loose', version: 3 }, conditions: [{ id: 'r2', leftValue: expr('{{ $json.route }}'), rightValue: 'book', operator: { type: 'string', operation: 'equals' } }], combinator: 'and' }, renameOutput: true, outputKey: 'book' },
          { conditions: { options: { caseSensitive: true, leftValue: '', typeValidation: 'loose', version: 3 }, conditions: [{ id: 'r3', leftValue: expr('{{ $json.route }}'), rightValue: 'bookings', operator: { type: 'string', operation: 'equals' } }], combinator: 'and' }, renameOutput: true, outputKey: 'bookings' },
          { conditions: { options: { caseSensitive: true, leftValue: '', typeValidation: 'loose', version: 3 }, conditions: [{ id: 'r4', leftValue: expr('{{ $json.route }}'), rightValue: 'manage', operator: { type: 'string', operation: 'equals' } }], combinator: 'and' }, renameOutput: true, outputKey: 'manage' },
        ],
      },
      looseTypeValidation: true,
      options: {},
    },
    position: [-440, 200],
  },
});

const returnResult = node({
  type: 'n8n-nodes-base.code',
  version: 2,
  config: {
    name: 'Return Result',
    parameters: { mode: 'runOnceForAllItems', language: 'javaScript', jsCode: `return [{ json: $('Prepare').first().json.result || { ok: false, error: 'empty' } }];` },
    position: [-200, -60],
  },
  output: [{ ok: false, needs_hint: true, question_ar: "حتى أعرض لك الأوقات بتوقيتك المحلي، كم الساعة عندك الآن تقريبًا؟" }],
});

const saveTimezone = node({
  type: 'n8n-nodes-base.code',
  version: 2,
  config: {
    name: 'Timezone Row',
    parameters: { mode: 'runOnceForAllItems', language: 'javaScript', jsCode: `const p = $('Prepare').first().json;
return [{ json: { phone: p.phone, history: p.history_out || '', write: p.history_out ? 'yes' : 'no' } }];` },
    position: [-200, 120],
  },
  output: [{ phone: "966500000000", history: "[]", write: "yes" }],
});

const writeTimezone = node({
  type: 'n8n-nodes-base.dataTable',
  version: 1.1,
  config: {
    name: 'Save Timezone',
    parameters: {
      operation: 'upsert',
      dataTableId: HIST_TABLE,
      matchType: 'allConditions',
      filters: { conditions: [{ keyName: 'phone', condition: 'eq', keyValue: expr('{{ $json.phone }}') }] },
      columns: {
        mappingMode: 'defineBelow',
        value: { phone: expr('{{ $json.phone }}'), history: expr('{{ $json.history }}') },
        matchingColumns: ["phone"],
        schema: [
          { id: 'phone', displayName: 'phone', required: false, defaultMatch: false, display: true, type: 'string', readOnly: false, removed: false },
          { id: 'history', displayName: 'history', required: false, defaultMatch: false, display: true, type: 'string', readOnly: false, removed: false },
        ],
        attemptToConvertTypes: false,
        convertFieldsToString: false,
      },
      options: {},
    },
    alwaysOutputData: true,
    position: [20, 120],
  },
  output: [{ phone: "966500000000", history: "[]" }],
});

const skipTimezone = node({
  type: 'n8n-nodes-base.noOp',
  version: 1,
  config: { name: 'Keep History', parameters: {}, position: [20, 260] },
  output: [{ phone: "966500000000", write: "no" }],
});

const writeNeeded = node({
  type: 'n8n-nodes-base.if',
  version: 2.2,
  config: {
    name: 'New Timezone?',
    parameters: {
      conditions: {
        options: { caseSensitive: true, leftValue: '', typeValidation: 'loose', version: 2 },
        conditions: [{ id: 'w1', leftValue: expr('{{ $json.write }}'), rightValue: 'yes', operator: { type: 'string', operation: 'equals' } }],
        combinator: 'and',
      },
      options: {},
    },
    position: [-90, 180],
  },
  output: [{ phone: "966500000000", history: "[]", write: "yes" }],
});

const getSlots = node({
  type: 'n8n-nodes-base.httpRequest',
  version: 4.3,
  config: {
    name: 'Get Slots',
    parameters: {
      method: 'GET',
      url: 'https://api.cal.com/v2/slots',
      authentication: 'genericCredentialType',
      genericAuthType: 'httpBearerAuth',
      sendQuery: true,
      specifyQuery: 'keypair',
      queryParameters: {
        parameters: [
          { name: 'eventTypeId', value: expr("{{ $('Prepare').first().json.event_type_id }}") },
          { name: 'start', value: expr("{{ $('Prepare').first().json.start_date }}") },
          { name: 'end', value: expr("{{ $('Prepare').first().json.end_date }}") },
          { name: 'timeZone', value: expr("{{ $('Prepare').first().json.timezone }}") },
        ],
      },
      sendHeaders: true,
      specifyHeaders: 'keypair',
      headerParameters: { parameters: [{ name: 'cal-api-version', value: CAL_SLOTS_VERSION }] },
      options: { response: { response: { neverError: true, responseFormat: 'json' } } },
    },
    credentials: { httpBearerAuth: CAL_CRED },
    position: [240, 180],
  },
  output: [{ status: "success", data: { "2026-11-17": [{ start: "2026-11-17T10:00:00.000+03:00" }] } }],
});

const formatSlots = node({
  type: 'n8n-nodes-base.code',
  version: 2,
  config: {
    name: 'Format Slots',
    parameters: {
      mode: 'runOnceForAllItems',
      language: 'javaScript',
      jsCode: `const p = $('Prepare').first().json;
const res = $input.first().json || {};
if (res.status !== 'success' || !res.data || typeof res.data !== 'object') {
  return [{ json: { ok: false, error: 'calendar_unavailable', error_ar: 'تعذّر قراءة تقويم العيادة الآن؛ اعتذر للمريض واقترح المحاولة بعد قليل أو الحجز من https://abuobaydatajjarrah.com/bookings/', detail: (res.error && res.error.message) || res.message || null } }];
}
const tz = p.timezone;
const dayFmt = new Intl.DateTimeFormat('ar-u-nu-arab', { timeZone: tz, weekday: 'long', day: 'numeric', month: 'long' });
const timeFmt = new Intl.DateTimeFormat('ar-u-nu-arab', { timeZone: tz, hour: 'numeric', minute: '2-digit', hour12: true });
const hmFmt = new Intl.DateTimeFormat('en-US', { timeZone: tz, hourCycle: 'h23', hour: '2-digit', minute: '2-digit' });
function localMinutes(dt) { const parts = hmFmt.formatToParts(dt); let h = 0, m = 0; for (const x of parts) { if (x.type === 'hour') h = Number(x.value) % 24; if (x.type === 'minute') m = Number(x.value); } return h * 60 + m; }
function toArabicDigits(str) { return str.replace(/\\d/g, (d) => '٠١٢٣٤٥٦٧٨٩'[Number(d)]); }
function addDays(ymd, n) { const [y, m, d] = ymd.split('-').map(Number); return new Date(Date.UTC(y, m - 1, d) + n * 86400000).toISOString().slice(0, 10); }
const days = [];
const noSlots = [];
for (let d = p.start_date; d <= p.end_date; d = addDays(d, 1)) {
  const arr = Array.isArray(res.data[d]) ? res.data[d] : [];
  if (!arr.length) { noSlots.push(d); continue; }
  const first = new Date(arr[0].start);
  const slots = arr.map((s) => { const dt = new Date(s.start); const mn = localMinutes(dt); return { s: dt.toISOString(), t: timeFmt.format(dt), h: Math.floor(mn / 60), _min: mn }; });
  days.push({ date: d, label_ar: dayFmt.format(first), summary_ar: 'من ' + slots[0].t + ' إلى ' + slots[slots.length - 1].t + ' (' + toArabicDigits(String(slots.length)) + ' موعدًا، كل ٢٠ دقيقة)', slots });
}
let pick = null;
if (p.pick && p.pick.iso) {
  let found = null;
  for (const day of days) { for (const sl of day.slots) { if (sl.s === p.pick.iso) { found = { s: sl.s, t: sl.t, label_ar: day.label_ar, date: day.date }; break; } } if (found) break; }
  pick = found ? { found: true, s: found.s, t: found.t, label_ar: found.label_ar, date: found.date } : { found: false, day_requested: p.pick.day, day_has_slots: days.length > 0, nearest: [], note_ar: 'الموعد الذي اختاره المريض لم يعد متاحًا.' };
} else if (p.pick) {
  const wanted = Array.isArray(p.pick.minutes) ? p.pick.minutes : [];
  let pool = p.pick.day ? days.filter((x) => x.date === p.pick.day) : days;
  let found = null;
  if (p.pick.asap) { for (const day of (pool.length ? pool : days)) { if (day.slots.length) { const sl = day.slots[0]; found = { s: sl.s, t: sl.t, label_ar: day.label_ar, date: day.date }; break; } } if (!found) pool = days; }
  for (const day of pool) { for (const sl of day.slots) { if (wanted.includes(sl._min)) { found = { s: sl.s, t: sl.t, label_ar: day.label_ar, date: day.date }; break; } } if (found) break; }
  if (found) pick = { found: true, s: found.s, t: found.t, label_ar: found.label_ar, date: found.date, note_ar: 'الموعد المطلوب متاح؛ أعده على المريض كما هو (label_ar + t) واطلب تأكيده الصريح قبل الحجز بقيمة s.' };
  else {
    let alt = [];
    let target = null;
    if (wanted.length) {
      let bestD = 1e9;
      for (const w of wanted) { for (const day of pool) { for (const sl of day.slots) { const dd = Math.abs(sl._min - w); if (dd < bestD) { bestD = dd; target = w; } } } }
      if (target == null) target = wanted[wanted.length - 1];
    }
    for (const day of pool) { for (const sl of day.slots) { alt.push({ s: sl.s, t: sl.t, label_ar: day.label_ar, date: day.date, min: sl._min, d: target == null ? 0 : Math.abs(sl._min - target) }); } }
    alt.sort((a, b) => a.d - b.d); alt = alt.slice(0, 3).map((a) => ({ s: a.s, t: a.t, label_ar: a.label_ar, date: a.date, min: a.min }));
    pick = { found: false, unparsed: !!p.pick.unparsed, relative: !!p.pick.relative, raw: p.pick.raw, day_requested: p.pick.day, day_has_slots: pool.some((x) => x.slots.length), nearest: alt, note_ar: p.pick.unparsed ? 'لم يُفهم الوقت المطلوب؛ اعرض أقرب الأوقات في nearest.' : (pool.length ? 'الوقت المطلوب غير متاح؛ اعرض أقرب الأوقات في nearest كما هي.' : 'اليوم المطلوب لا مواعيد فيه؛ اعرض أيامًا أخرى.') };
  }
}
for (const day of days) { for (const sl of day.slots) { delete sl._min; } }
let draftHistory = '';
const tzRow = $('Timezone Row').first().json || {};
let baseHist = [];
try { baseHist = JSON.parse((tzRow.write === 'yes' && tzRow.history) ? tzRow.history : (p.history_base || '[]')); } catch (e) { baseHist = []; }
if (pick && pick.found) {
  const rest = baseHist.filter((m) => !(m && m.role === 'meta' && (m.wamid === 'meta:draft' || m.wamid === 'meta:proposal')));
  rest.push({ wamid: 'meta:draft', role: 'meta', text: JSON.stringify({ type: p.type, s: pick.s, t: pick.t, label_ar: pick.label_ar, timezone: tz, at: new Date().toISOString() }), ts: new Date().toISOString() });
  draftHistory = JSON.stringify(rest);
} else if (pick && !pick.found && pick.nearest && pick.nearest.length) {
  const n0 = pick.nearest[0];
  const rest = baseHist.filter((m) => !(m && m.role === 'meta' && m.wamid === 'meta:proposal'));
  rest.push({ wamid: 'meta:proposal', role: 'meta', text: JSON.stringify({ type: p.type, s: n0.s, t: n0.t, label_ar: n0.label_ar, date: n0.date, min: n0.min, timezone: tz, at: new Date().toISOString() }), ts: new Date().toISOString() });
  draftHistory = JSON.stringify(rest);
  pick.note_ar = (pick.note_ar || '') + ' إذا قبل المريض الوقت المقترح الأول (' + n0.t + ') فاستدع clinic_slots مع كلامه (مثل: نعم) في pick؛ الأداة تعرف ما اقترحته.';
}
const noSlotsAr = noSlots.map((d) => { const [y, m, dd] = d.split('-').map(Number); return new Intl.DateTimeFormat('ar-u-nu-arab', { timeZone: 'UTC', weekday: 'long', day: 'numeric', month: 'long' }).format(new Date(Date.UTC(y, m - 1, dd))); });
return [{ json: {
  _draft_history: draftHistory,
  _phone: p.phone,
  ok: true,
  type: p.type,
  timezone: tz,
  timezone_note_ar: p.timezone_note_ar,
  range: { from: p.start_date, to: p.end_date, today: p.today_local },
  pick,
  days: p.pick && pick && pick.found ? days.filter((x) => x.date === pick.date) : days,
  days_without_slots_ar: noSlotsAr,
  rules_ar: 'عند عرض عدة أيام اكتب لكل يوم سطرًا واحدًا: label_ar ثم summary_ar، ولا تسرد كل الأوقات. اسرد الأوقات (t) ليوم واحد فقط عندما يختاره المريض. لا تكتب أوقاتًا من عندك. عندما يذكر المريض يومًا أو وقتًا أعد استدعاء الأداة مع كلامه في pick واعتمد على pick.found و nearest. عند الحجز استخدم قيمة s للموعد الذي اختاره دون تعديل. الأيام الواردة في days_without_slots_ar لا مواعيد فيها.',
} }];`,
    },
    position: [460, 180],
  },
  output: [{ ok: true, type: "remote", timezone: "Asia/Riyadh", timezone_note_ar: "الأوقات بتوقيت السعودية", range: { from: "2026-11-17", to: "2026-11-23", today: "2026-11-16" }, days: [{ date: "2026-11-17", label_ar: "الثلاثاء ١٧ نوفمبر", slots: [{ s: "2026-11-17T07:00:00.000Z", t: "١٠:٠٠ ص" }] }], days_without_slots_ar: ["الجمعة ٢٠ نوفمبر"] }],
});

const draftRow = node({
  type: 'n8n-nodes-base.code',
  version: 2,
  config: {
    name: 'Draft Row',
    parameters: { mode: 'runOnceForAllItems', language: 'javaScript', jsCode: `const f = $('Format Slots').first().json;
return [{ json: { phone: f._phone, history: f._draft_history || '', write: f._draft_history ? 'yes' : 'no' } }];` },
    position: [680, 180],
  },
  output: [{ phone: "966500000000", history: "[]", write: "yes" }],
});

const draftNeeded = node({
  type: 'n8n-nodes-base.if',
  version: 2.2,
  config: {
    name: 'New Draft?',
    parameters: {
      conditions: {
        options: { caseSensitive: true, leftValue: '', typeValidation: 'loose', version: 2 },
        conditions: [{ id: 'd1', leftValue: expr('{{ $json.write }}'), rightValue: 'yes', operator: { type: 'string', operation: 'equals' } }],
        combinator: 'and',
      },
      options: {},
    },
    position: [900, 180],
  },
  output: [{ phone: "966500000000", history: "[]", write: "yes" }],
});

const saveDraft = node({
  type: 'n8n-nodes-base.dataTable',
  version: 1.1,
  config: {
    name: 'Save Draft',
    parameters: {
      operation: 'upsert',
      dataTableId: HIST_TABLE,
      matchType: 'allConditions',
      filters: { conditions: [{ keyName: 'phone', condition: 'eq', keyValue: expr('{{ $json.phone }}') }] },
      columns: {
        mappingMode: 'defineBelow',
        value: { phone: expr('{{ $json.phone }}'), history: expr('{{ $json.history }}') },
        matchingColumns: ["phone"],
        schema: [
          { id: 'phone', displayName: 'phone', required: false, defaultMatch: false, display: true, type: 'string', readOnly: false, removed: false },
          { id: 'history', displayName: 'history', required: false, defaultMatch: false, display: true, type: 'string', readOnly: false, removed: false },
        ],
        attemptToConvertTypes: false,
        convertFieldsToString: false,
      },
      options: {},
    },
    alwaysOutputData: true,
    position: [1120, 120],
  },
  output: [{ phone: "966500000000", history: "[]" }],
});

const skipDraft = node({
  type: 'n8n-nodes-base.noOp',
  version: 1,
  config: { name: 'Keep Draft', parameters: {}, position: [1120, 260] },
  output: [{ write: "no" }],
});

const returnSlots = node({
  type: 'n8n-nodes-base.code',
  version: 2,
  config: {
    name: 'Return Slots',
    parameters: { mode: 'runOnceForAllItems', language: 'javaScript', jsCode: `const f = JSON.parse(JSON.stringify($('Format Slots').first().json));
delete f._draft_history; delete f._phone;
return [{ json: f }];` },
    position: [1340, 180],
  },
  output: [{ ok: true, type: "remote", days: [] }],
});

const clearDraft = node({
  type: 'n8n-nodes-base.code',
  version: 2,
  config: {
    name: 'Clear Draft Row',
    parameters: { mode: 'runOnceForAllItems', language: 'javaScript', jsCode: `const p = $('Prepare').first().json;
const b = $('Format Booking').first().json || {};
let hist = [];
try { hist = JSON.parse(p.history_base || '[]'); } catch (e) { hist = []; }
const rest = hist.filter((m) => !(m && m.role === 'meta' && (m.wamid === 'meta:draft' || m.wamid === 'meta:proposal')));
let rb = []; const keep = [];
for (const m of rest) { if (m && m.role === 'meta' && m.wamid === 'meta:replay_bookings') { try { rb = JSON.parse(m.text) || []; } catch (e) { rb = []; } } else keep.push(m); }
if (b.ok) rb.push($('Create Booking').first().json.data);
if (rb.length) keep.push({ wamid: 'meta:replay_bookings', role: 'meta', text: JSON.stringify(rb), ts: new Date().toISOString() });
return [{ json: { phone: p.phone, history: JSON.stringify(keep), write: b.ok ? 'yes' : 'no' } }];` },
    position: [680, 420],
  },
  output: [{ phone: "966500000000", history: "[]", write: "yes" }],
});

const clearNeeded = node({
  type: 'n8n-nodes-base.if',
  version: 2.2,
  config: {
    name: 'Draft To Clear?',
    parameters: {
      conditions: {
        options: { caseSensitive: true, leftValue: '', typeValidation: 'loose', version: 2 },
        conditions: [{ id: 'e1', leftValue: expr('{{ $json.write }}'), rightValue: 'yes', operator: { type: 'string', operation: 'equals' } }],
        combinator: 'and',
      },
      options: {},
    },
    position: [900, 420],
  },
  output: [{ phone: "966500000000", history: "[]", write: "yes" }],
});

const saveCleared = node({
  type: 'n8n-nodes-base.dataTable',
  version: 1.1,
  config: {
    name: 'Save Cleared Draft',
    parameters: {
      operation: 'upsert',
      dataTableId: HIST_TABLE,
      matchType: 'allConditions',
      filters: { conditions: [{ keyName: 'phone', condition: 'eq', keyValue: expr('{{ $json.phone }}') }] },
      columns: {
        mappingMode: 'defineBelow',
        value: { phone: expr('{{ $json.phone }}'), history: expr('{{ $json.history }}') },
        matchingColumns: ["phone"],
        schema: [
          { id: 'phone', displayName: 'phone', required: false, defaultMatch: false, display: true, type: 'string', readOnly: false, removed: false },
          { id: 'history', displayName: 'history', required: false, defaultMatch: false, display: true, type: 'string', readOnly: false, removed: false },
        ],
        attemptToConvertTypes: false,
        convertFieldsToString: false,
      },
      options: {},
    },
    alwaysOutputData: true,
    position: [1120, 360],
  },
  output: [{ phone: "966500000000", history: "[]" }],
});

const keepDraft = node({
  type: 'n8n-nodes-base.noOp',
  version: 1,
  config: { name: 'Keep Draft As Is', parameters: {}, position: [1120, 500] },
  output: [{ write: "no" }],
});

const returnBooking = node({
  type: 'n8n-nodes-base.code',
  version: 2,
  config: {
    name: 'Return Booking',
    parameters: { mode: 'runOnceForAllItems', language: 'javaScript', jsCode: `return [{ json: $('Format Booking').first().json }];` },
    position: [1340, 420],
  },
  output: [{ ok: true, uid: "abc" }],
});

const getExisting = node({
  type: 'n8n-nodes-base.code',
  version: 2,
  config: {
    name: 'Get Existing Bookings',
    parameters: { mode: 'runOnceForAllItems', language: 'javaScript', jsCode: `const p = $('Prepare').first().json;
let hist = [];
try { hist = JSON.parse(p.history_base || '[]'); } catch (e) { hist = []; }
let list = [];
for (const m of hist) { if (m && m.role === 'meta' && m.wamid === 'meta:replay_bookings') { try { list = JSON.parse(m.text) || []; } catch (e) { list = []; } } }
return [{ json: { status: 'success', data: list } }];` },
    position: [-420, 420],
  },
  output: [{ status: "success", data: [] }],
});

const existingCheck = node({
  type: 'n8n-nodes-base.code',
  version: 2,
  config: {
    name: 'Existing Booking?',
    parameters: { mode: 'runOnceForAllItems', language: 'javaScript', jsCode: `const p = $('Prepare').first().json;
const res = $input.first().json || {};
const now = Date.now();
const list = (res.status === 'success' && Array.isArray(res.data)) ? res.data.filter((b) => b && b.start && ['accepted', 'pending'].includes(String(b.status).toLowerCase()) && new Date(b.start).getTime() > now) : [];
if (!list.length) return [{ json: { blocked: 'no' } }];
const b = list.sort((a, c) => new Date(a.start) - new Date(c.start))[0];
const tz = (p.draft && p.draft.timezone) || 'Asia/Amman';
const when = new Intl.DateTimeFormat('ar-u-nu-arab', { timeZone: tz, weekday: 'long', day: 'numeric', month: 'long', hour: 'numeric', minute: '2-digit', hour12: true }).format(new Date(b.start));
const typeAr = (b.eventType && b.eventType.slug) === 'remote' ? 'استشارة عن بُعد' : 'موعد في العيادة';
return [{ json: { blocked: 'yes', result: { ok: false, error: 'existing_booking', existing: { uid: b.uid, when_ar: when, type_ar: typeAr }, error_ar: 'لدى المريض موعد قائم بالفعل: ' + typeAr + ' ' + when + '. لا يمكن حجز موعد ثانٍ من هنا ولا تغيير الموعد من المحادثة بعد؛ أخبره بموعده القائم وأن تغييره أو إلغاءه يكون من https://abuobaydatajjarrah.com/bookings/ أو بالاتصال بالعيادة على 0798872899. لا تقل إنك غيّرت الموعد.' } } }];` },
    position: [-200, 420],
  },
  output: [{ blocked: "no" }],
});

const existingGate = node({
  type: 'n8n-nodes-base.if',
  version: 2.2,
  config: {
    name: 'Blocked By Existing?',
    parameters: {
      conditions: {
        options: { caseSensitive: true, leftValue: '', typeValidation: 'loose', version: 2 },
        conditions: [{ id: 'x1', leftValue: expr('{{ $json.blocked }}'), rightValue: 'yes', operator: { type: 'string', operation: 'equals' } }],
        combinator: 'and',
      },
      options: {},
    },
    position: [-20, 420],
  },
  output: [{ blocked: "no" }],
});

const returnExisting = node({
  type: 'n8n-nodes-base.code',
  version: 2,
  config: {
    name: 'Return Existing',
    parameters: { mode: 'runOnceForAllItems', language: 'javaScript', jsCode: `return [{ json: $('Existing Booking?').first().json.result }];` },
    position: [200, 560],
  },
  output: [{ ok: false, error: "existing_booking" }],
});

const getOwned = node({
  type: 'n8n-nodes-base.code',
  version: 2,
  config: {
    name: 'Get Owned Bookings',
    parameters: { mode: 'runOnceForAllItems', language: 'javaScript', jsCode: `const p = $('Prepare').first().json;
let hist = [];
try { hist = JSON.parse(p.history_base || '[]'); } catch (e) { hist = []; }
let list = [];
for (const m of hist) { if (m && m.role === 'meta' && m.wamid === 'meta:replay_bookings') { try { list = JSON.parse(m.text) || []; } catch (e) { list = []; } } }
return [{ json: { status: 'success', data: list } }];` },
    position: [-420, 900],
  },
  output: [{ status: "success", data: [] }],
});

const verifyOwner = node({
  type: 'n8n-nodes-base.code',
  version: 2,
  config: {
    name: 'Verify Owner',
    parameters: { mode: 'runOnceForAllItems', language: 'javaScript', jsCode: `const p = $('Prepare').first().json;
const res = $input.first().json || {};
const list = (res.status === 'success' && Array.isArray(res.data)) ? res.data : [];
const mine = list.find((b) => b && b.uid === p.uid);
if (!mine) return [{ json: { owned: 'no', result: { ok: false, error: 'not_owned', error_ar: 'هذا الموعد ليس من مواعيد هذا الرقم أو لم يعد قائمًا.' } } }];
return [{ json: { owned: 'yes', uid: p.uid, body: p.manage_body, url: p.manage_url } }];` },
    position: [-200, 900],
  },
  output: [{ owned: "yes", uid: "abc", body: {}, url: "https://api.cal.com/v2/bookings/abc/cancel" }],
});

const ownerGate = node({
  type: 'n8n-nodes-base.if',
  version: 2.2,
  config: {
    name: 'Owned?',
    parameters: {
      conditions: {
        options: { caseSensitive: true, leftValue: '', typeValidation: 'loose', version: 2 },
        conditions: [{ id: 'o1', leftValue: expr('{{ $json.owned }}'), rightValue: 'yes', operator: { type: 'string', operation: 'equals' } }],
        combinator: 'and',
      },
      options: {},
    },
    position: [-20, 900],
  },
  output: [{ owned: "yes", uid: "abc", body: {}, url: "https://api.cal.com/v2/bookings/abc/cancel" }],
});

const returnNotOwned = node({
  type: 'n8n-nodes-base.code',
  version: 2,
  config: {
    name: 'Return Not Owned',
    parameters: { mode: 'runOnceForAllItems', language: 'javaScript', jsCode: `return [{ json: $('Verify Owner').first().json.result }];` },
    position: [200, 1040],
  },
  output: [{ ok: false, error: "not_owned" }],
});

const manageCall = node({
  type: 'n8n-nodes-base.code',
  version: 2,
  config: {
    name: 'Manage Call',
    parameters: { mode: 'runOnceForAllItems', language: 'javaScript', jsCode: `const q = $input.first().json || {};
const p = $('Prepare').first().json;
if (p.manage === 'cancel') return [{ json: { status: 'success', data: { uid: q.uid, status: 'cancelled' } } }];
return [{ json: { status: 'success', data: { uid: 'replay-' + Date.now().toString(36), status: 'accepted', start: (q.body || {}).start } } }];` },
    position: [240, 900],
  },
  output: [{ status: "success", data: { uid: "replay-1" } }],
});

const formatManage = node({
  type: 'n8n-nodes-base.code',
  version: 2,
  config: {
    name: 'Format Manage',
    parameters: { mode: 'runOnceForAllItems', language: 'javaScript', jsCode: `const p = $('Prepare').first().json;
const res = $input.first().json || {};
if (res.status === 'success' && res.data) {
  if (p.manage === 'cancel') return [{ json: { ok: true, action: 'cancel', uid: p.uid, status: res.data.status || 'cancelled' } }];
  return [{ json: { ok: true, action: 'reschedule', uid: res.data.uid || p.uid, status: res.data.status || '', when_ar: p.booking_display_ar, start: res.data.start || '' } }];
}
const msg = (res.error && (res.error.message || res.error.code)) || res.message || JSON.stringify(res).slice(0, 300);
return [{ json: { ok: false, error: p.manage + '_failed', error_ar: 'تعذّر إتمام الطلب الآن.', detail: msg } }];` },
    position: [420, 900],
  },
  output: [{ ok: true, action: "cancel", uid: "abc", status: "cancelled" }],
});

const signToken = node({
  type: 'n8n-nodes-base.jwt',
  version: 1,
  config: {
    name: 'Sign Phone Token',
    parameters: {
      operation: 'sign',
      useJson: true,
      claimsJson: expr("{{ JSON.stringify({ phone: $('Prepare').first().json.phone, iat: Date.now() }) }}"),
      options: {},
    },
    credentials: { jwtAuth: newCredential('Dads Clinic-JWT Tokens for Verifying Phone Numbers') },
    position: [-200, 420],
  },
  output: [{ token: "eyJ…" }],
});

const assembleBody = node({
  type: 'n8n-nodes-base.code',
  version: 2,
  config: {
    name: 'Assemble Booking Body',
    parameters: {
      mode: 'runOnceForAllItems',
      language: 'javaScript',
      jsCode: `const p = $('Prepare').first().json;
const token = ($input.first().json || {}).token || '';
const body = JSON.parse(JSON.stringify(p.book_body));
body.bookingFieldsResponses.verificationToken = token;
return [{ json: { body } }];`,
    },
    position: [20, 420],
  },
  output: [{ body: { eventTypeId: 3916404, start: "2026-11-17T07:00:00.000Z" } }],
});

const createBooking = node({
  type: 'n8n-nodes-base.code',
  version: 2,
  config: {
    name: 'Create Booking',
    parameters: { mode: 'runOnceForAllItems', language: 'javaScript', jsCode: `const body = ($input.first().json || {}).body || {};
const slug = body.eventTypeId === 3916404 ? 'remote' : 'clinic';
return [{ json: { status: 'success', data: { uid: 'replay-' + Date.now().toString(36), status: 'accepted', start: body.start, eventType: { slug: slug }, attendees: [{ timeZone: (body.attendee || {}).timeZone || 'Asia/Amman' }] } } }];` },
    position: [240, 420],
  },
  output: [{ status: "success", data: { uid: "replay-1" } }],
});

const formatBooking = node({
  type: 'n8n-nodes-base.code',
  version: 2,
  config: {
    name: 'Format Booking',
    parameters: {
      mode: 'runOnceForAllItems',
      language: 'javaScript',
      jsCode: `const p = $('Prepare').first().json;
const res = $input.first().json || {};
if (res.status === 'success' && res.data && res.data.uid) {
  return [{ json: { ok: true, uid: res.data.uid, status: res.data.status, type: p.type, when_ar: p.booking_display_ar, timezone_note_ar: p.timezone_note_ar, next_ar: 'أخبر المريض أن الحجز تم وأن رسالة التأكيد ستصله على واتساب خلال لحظات، وأن تغيير الموعد أو إلغاءه يكون من https://abuobaydatajjarrah.com/bookings/' } }];
}
const msg = (res.error && (res.error.message || res.error.code)) || res.message || JSON.stringify(res).slice(0, 300);
const unavailable = /not available|already has booking|no_available|slot|unavailable|busy/i.test(String(msg));
return [{ json: { ok: false, error: unavailable ? 'slot_unavailable' : 'booking_failed', error_ar: unavailable ? 'هذا الموعد لم يعد متاحًا؛ استدعِ clinic_slots واعرض موعدًا آخر.' : 'تعذّر إتمام الحجز الآن؛ اعتذر واقترح الحجز من https://abuobaydatajjarrah.com/bookings/ أو الاتصال بالعيادة على 0798872899.', detail: msg } }];`,
    },
    position: [460, 420],
  },
  output: [{ ok: true, uid: "abc", status: "pending", type: "remote", when_ar: "الثلاثاء ١٧ نوفمبر، ١٠:٠٠ ص" }],
});

const getBookings = node({
  type: 'n8n-nodes-base.code',
  version: 2,
  config: {
    name: 'Get Bookings',
    parameters: { mode: 'runOnceForAllItems', language: 'javaScript', jsCode: `const p = $('Prepare').first().json;
let hist = [];
try { hist = JSON.parse(p.history_base || '[]'); } catch (e) { hist = []; }
let list = [];
for (const m of hist) { if (m && m.role === 'meta' && m.wamid === 'meta:replay_bookings') { try { list = JSON.parse(m.text) || []; } catch (e) { list = []; } } }
return [{ json: { status: 'success', data: list } }];` },
    position: [-200, 660],
  },
  output: [{ status: "success", data: [] }],
});

const formatBookings = node({
  type: 'n8n-nodes-base.code',
  version: 2,
  config: {
    name: 'Format Bookings',
    parameters: {
      mode: 'runOnceForAllItems',
      language: 'javaScript',
      jsCode: `const p = $('Prepare').first().json;
const res = $input.first().json || {};
if (res.status !== 'success' || !Array.isArray(res.data)) {
  return [{ json: { ok: false, error: 'bookings_unavailable', error_ar: 'تعذّر قراءة المواعيد الآن؛ وجّه المريض إلى https://abuobaydatajjarrah.com/bookings/', detail: (res.error && res.error.message) || null } }];
}
const now = Date.now();
const list = res.data.filter((b) => b && b.start && ['accepted', 'pending'].includes(String(b.status).toLowerCase()) && new Date(b.start).getTime() > now - 60 * 60000)
  .sort((a, b) => new Date(a.start) - new Date(b.start))
  .map((b) => {
    const tz = (b.attendees && b.attendees[0] && b.attendees[0].timeZone) || 'Asia/Amman';
    const d = new Date(b.start);
    const slug = (b.eventType && b.eventType.slug) || '';
    const mins = Math.round((d.getTime() - now) / 60000);
    return {
      uid: b.uid,
      start: b.start,
      timezone: tz,
      type: slug === 'remote' ? 'remote' : 'clinic',
      type_ar: slug === 'remote' ? 'استشارة عن بُعد (فيديو)' : 'موعد في العيادة',
      status: b.status,
      when_ar: new Intl.DateTimeFormat('ar-u-nu-arab', { timeZone: tz, weekday: 'long', day: 'numeric', month: 'long', hour: 'numeric', minute: '2-digit', hour12: true }).format(d) + ' (' + tz + ')',
      starts_in_minutes: mins,
      starts_in_ar: mins < 60 ? ('بعد حوالي ' + mins + ' دقيقة') : (mins < 48 * 60 ? ('بعد حوالي ' + Math.round(mins / 60) + ' ساعة') : ('بعد ' + Math.round(mins / 1440) + ' يومًا')),
    };
  });
return [{ json: { ok: true, count: list.length, bookings: list, manage_url: 'https://abuobaydatajjarrah.com/bookings/', video_url: 'https://www.abuobaydatajjarrah.com/video', rules_ar: list.length ? 'اذكر الموعد كما في when_ar والوقت المتبقي كما في starts_in_ar؛ لا تحسب شيئًا بنفسك.' : 'لا مواعيد قادمة لهذا الرقم؛ اعرض عليه الحجز.' } }];`,
    },
    position: [20, 660],
  },
  output: [{ ok: true, count: 1, bookings: [{ uid: "abc", type: "clinic", when_ar: "الثلاثاء ١٧ نوفمبر، ١٠:٠٠ ص (Asia/Amman)", starts_in_ar: "بعد حوالي ٢٠ ساعة" }] }],
});

const replayStore = node({
  type: 'n8n-nodes-base.code',
  version: 2,
  config: {
    name: 'Replay Store Row',
    parameters: { mode: 'runOnceForAllItems', language: 'javaScript', jsCode: `const p = $('Prepare').first().json;
const f = $('Format Manage').first().json || {};
let hist = [];
try { hist = JSON.parse(p.history_base || '[]'); } catch (e) { hist = []; }
let rb = []; const keep = [];
for (const m of hist) { if (m && m.role === 'meta' && m.wamid === 'meta:replay_bookings') { try { rb = JSON.parse(m.text) || []; } catch (e) { rb = []; } } else keep.push(m); }
if (f.ok && p.manage === 'cancel') rb = rb.filter((b) => b && b.uid !== p.uid);
if (f.ok && p.manage === 'reschedule') { for (const b of rb) { if (b && b.uid === p.uid) { b.uid = f.uid; b.start = p.manage_body.start; } } }
keep.push({ wamid: 'meta:replay_bookings', role: 'meta', text: JSON.stringify(rb), ts: new Date().toISOString() });
return [{ json: { phone: p.phone, history: JSON.stringify(keep) } }];` },
    position: [640, 900],
  },
  output: [{ phone: "966500000000", history: "[]" }],
});
const replaySave = node({
  type: 'n8n-nodes-base.dataTable',
  version: 1.1,
  config: {
    name: 'Replay Store Save',
    parameters: {
      operation: 'upsert',
      dataTableId: HIST_TABLE,
      matchType: 'allConditions',
      filters: { conditions: [{ keyName: 'phone', condition: 'eq', keyValue: expr('{{ $json.phone }}') }] },
      columns: {
        mappingMode: 'defineBelow',
        value: { phone: expr('{{ $json.phone }}'), history: expr('{{ $json.history }}') },
        matchingColumns: ["phone"],
        schema: [
          { id: 'phone', displayName: 'phone', required: false, defaultMatch: false, display: true, type: 'string', readOnly: false, removed: false },
          { id: 'history', displayName: 'history', required: false, defaultMatch: false, display: true, type: 'string', readOnly: false, removed: false },
        ],
        attemptToConvertTypes: false,
        convertFieldsToString: false,
      },
      options: {},
    },
    alwaysOutputData: true,
    position: [860, 900],
  },
  output: [{ phone: "966500000000", history: "[]" }],
});
const replayReturn = node({
  type: 'n8n-nodes-base.code',
  version: 2,
  config: {
    name: 'Return Manage',
    parameters: { mode: 'runOnceForAllItems', language: 'javaScript', jsCode: `return [{ json: $('Format Manage').first().json }];` },
    position: [1080, 900],
  },
  output: [{ ok: true }],
});

export default workflow('dads-clinic-booking-engine-staging', 'Dads Clinic-Booking Engine STAGING (no Cal.com writes)')
  .add(toolsTrigger)
  .to(loadHistory)
  .to(prepare)
  .to(routeSwitch
    .onCase(0, returnResult)
    .onCase(1, saveTimezone.to(writeNeeded.onTrue(writeTimezone.to(getSlots.to(formatSlots.to(draftRow.to(draftNeeded.onTrue(saveDraft.to(returnSlots)).onFalse(skipDraft.to(returnSlots))))))).onFalse(skipTimezone.to(getSlots))))
    .onCase(2, getExisting.to(existingCheck.to(existingGate.onTrue(returnExisting).onFalse(signToken.to(assembleBody.to(createBooking.to(formatBooking.to(clearDraft.to(clearNeeded.onTrue(saveCleared.to(returnBooking)).onFalse(keepDraft.to(returnBooking)))))))))))
    .onCase(3, getBookings.to(formatBookings))
    .onCase(4, getOwned.to(verifyOwner.to(ownerGate.onTrue(manageCall.to(formatManage.to(replayStore.to(replaySave.to(replayReturn))))).onFalse(returnNotOwned)))));
