// 생기부 메이트 — 담임용 PDF 점검
// 나이스 [학생부 항목별 조회]에서 저장한 PDF를 브라우저 안에서만 읽어 점검한다.
// 파일은 서버로 보내지 않고 저장하지 않는다. AI 맞춤법 검사를 누를 때만 이름과 번호를 뺀 문장을 보낸다.

const PDFJS_VER = '4.10.38';
const PDFJS_BASE = `https://cdn.jsdelivr.net/npm/pdfjs-dist@${PDFJS_VER}`;
let pdfjsLib = null;

async function loadPdfJs() {
  if (pdfjsLib) return pdfjsLib;
  pdfjsLib = await import(`${PDFJS_BASE}/build/pdf.min.mjs`);
  pdfjsLib.GlobalWorkerOptions.workerSrc = `${PDFJS_BASE}/build/pdf.worker.min.mjs`;
  return pdfjsLib;
}

// ---------- 1. PDF에서 표 칸과 글자 읽기 ----------
function mulMatrix(m, n) {
  return [
    m[0] * n[0] + m[2] * n[1], m[1] * n[0] + m[3] * n[1],
    m[0] * n[2] + m[2] * n[3], m[1] * n[2] + m[3] * n[3],
    m[0] * n[4] + m[2] * n[5] + m[4], m[1] * n[4] + m[3] * n[5] + m[5],
  ];
}
function applyMatrix(m, x, y) {
  return [m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5]];
}

// 색을 채운 사각형(표의 칸)을 화면 좌표로 모은다.
async function readPageCells(page, viewport) {
  const lib = pdfjsLib;
  const ol = await page.getOperatorList();
  const OPS = lib.OPS;
  let ctm = [1, 0, 0, 1, 0, 0];
  const stack = [];
  const rects = [];
  for (let i = 0; i < ol.fnArray.length; i++) {
    const fn = ol.fnArray[i];
    const args = ol.argsArray[i];
    if (fn === OPS.save) stack.push(ctm);
    else if (fn === OPS.restore) ctm = stack.pop() || [1, 0, 0, 1, 0, 0];
    else if (fn === OPS.transform) ctm = mulMatrix(ctm, args);
    else if (fn === OPS.constructPath && ol.fnArray[i + 1] === OPS.fill) {
      const [ops, coords] = args;
      let k = 0;
      for (const op of ops) {
        if (op === OPS.rectangle) {
          const [x, y, w, h] = coords.slice(k, k + 4);
          k += 4;
          const m = mulMatrix(viewport.transform, ctm);
          const pts = [[x, y], [x + w, y], [x, y + h], [x + w, y + h]].map(([a, b]) => applyMatrix(m, a, b));
          const xs = pts.map(p => p[0]), ys = pts.map(p => p[1]);
          const r = { x0: Math.min(...xs), x1: Math.max(...xs), y0: Math.min(...ys), y1: Math.max(...ys), items: [] };
          if (r.x1 - r.x0 > 4 && r.y1 - r.y0 > 4) rects.push(r);
        } else if (op === OPS.moveTo || op === OPS.lineTo) k += 2;
        else if (op === OPS.curveTo) k += 6;
        else if (op === OPS.curveTo2 || op === OPS.curveTo3) k += 4;
      }
    }
  }
  // 같은 칸이 겹쳐 그려진 것은 하나만 남긴다.
  const seen = new Set();
  return rects.filter(r => {
    const key = [r.x0, r.x1, r.y0, r.y1].map(v => Math.round(v)).join(',');
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

async function readPageItems(page, viewport) {
  const tc = await page.getTextContent();
  const items = [];
  for (const it of tc.items) {
    if (!it.str) continue;
    const [vx, vy] = applyMatrix(viewport.transform, it.transform[4], it.transform[5]);
    const fs = Math.hypot(it.transform[0], it.transform[1]) || 10;
    items.push({ str: it.str, x: vx, y: vy, w: it.width, fs });
  }
  return items;
}

// 칸 안의 글자를 줄로 묶는다. 띄어쓰기는 글자 사이 간격으로 다시 만든다(두 칸 띄어쓰기도 그대로 살린다).
function cellLines(items) {
  const visible = items.filter(i => i.str.trim());
  const sorted = visible.slice().sort((a, b) => a.y - b.y || a.x - b.x);
  const lines = [];
  for (const it of sorted) {
    const last = lines[lines.length - 1];
    if (last && Math.abs(last.y - it.y) < it.fs * 0.5) last.items.push(it);
    else lines.push({ y: it.y, items: [it] });
  }
  return lines.map(line => {
    const its = line.items.sort((a, b) => a.x - b.x);
    let text = '';
    let end = null;
    for (const it of its) {
      const s = it.str.replace(/\s+$/, '');
      const lead = it.str.length - it.str.replace(/^\s+/, '').length;
      if (end !== null) {
        const gap = it.x - end;
        const sp = it.fs * 0.52;
        const n = gap > sp * 0.45 ? Math.max(1, Math.round(gap / sp)) : 0;
        text += ' '.repeat(lead ? 0 : n);
      }
      text += lead && end === null ? s.trimStart() : s;
      end = it.x + it.w - (it.str.length - it.str.trimEnd().length) * it.fs * 0.52;
    }
    return { y: line.y, x0: its[0].x + (its[0].str.length - its[0].str.trimStart().length) * its[0].fs * 0.52, x1: end, text, fs: its[0].fs };
  });
}

// 줄이 바뀐 자리에 띄어쓰기가 있었는지 짐작한다.
// 다음 글자가 들어갈 자리가 남았는데 줄이 바뀌었으면 띄어쓰기 자리다.
// 빈칸 하나만 남은 애매한 경우는 앞 줄이 문장 부호나 낱말 끝(조사, 어미)으로 끝날 때만 띄운다.
function needBreakSpace(prevText, room, nextText, fs) {
  const firstW = /^[A-Za-z0-9.,()'"·\-:;!?\s]/.test(nextText) ? fs * 0.5 : fs;
  const spW = fs * 0.52;
  const wordEnd = /[을를은는의에게고며서와과로도만함음임여기한된던적인할써록면나지]$/.test(prevText) && !/^[을를은는의에과와로도]/.test(nextText);
  // 줄 끝까지 꽉 찬 줄도 끝의 빈칸은 지워지므로, 문장 부호나 확실한 조사·어미로 끝나면 띄운다.
  const strongEnd = /[을를은는의에와과며고여서함음임됨써록게]$/.test(prevText) && !/^[을를은는의에과와로도]/.test(nextText);
  return room >= firstW - 0.6 || /[.,!?)]$/.test(prevText) || strongEnd || (room >= spW * 0.8 && wordEnd);
}

// 줄을 이어 붙인다. 오른쪽 끝까지 찬 줄은 낱말 중간에서 바뀐 것이라 띄우지 않는다.
function joinLines(lines, right, left) {
  let out = '';
  const flags = [];
  lines.forEach((ln, i) => {
    let t = ln.text;
    // 줄 앞에 빈칸이 있는 경우(띄어쓰기 두 번이 줄 바꿈 자리에 걸린 경우)
    if (left !== null && ln.x0 - left > ln.fs * 0.4 && !/^희망분야/.test(t)) {
      t = ' ' + t;
      flags.push(out.length + (i ? 1 : 0));
    }
    if (i === 0) { out = t; return; }
    const prev = lines[i - 1];
    out += (needBreakSpace(prev.text, right - prev.x1, t, ln.fs) ? ' ' : '') + t;
  });
  return out;
}

const AREA_OF_TITLE = [
  [/세부능력/, 'seteuk'], [/창의적\s*체험활동/, 'changche'], [/행동특성/, 'haeng'],
  [/독서활동/, 'reading'], [/자유학기/, 'jujae'],
];

async function parseNeisPdf(file, onProgress) {
  const lib = await loadPdfJs();
  const buf = await file.arrayBuffer();
  const doc = await lib.getDocument({ data: buf, cMapUrl: `${PDFJS_BASE}/cmaps/`, cMapPacked: true }).promise;
  let title = '', klass = '', kind = '';
  const records = [];
  let warn = '';

  for (let p = 1; p <= doc.numPages; p++) {
    onProgress && onProgress(p, doc.numPages);
    const page = await doc.getPage(p);
    const viewport = page.getViewport({ scale: 1 });
    const [cells, items] = await Promise.all([readPageCells(page, viewport), readPageItems(page, viewport)]);

    if (p === 1) {
      const rows = cellLines(items);
      const t = rows.find(r => /학교생활기록부/.test(r.text));
      title = t ? t.text.replace(/\s+/g, ' ').trim().replace(/^학교생활기록부\s*/, '학교생활기록부 ') : file.name;
      const c = rows.map(r => r.text.match(/(\d)학년\s*(\d+)반/)).find(Boolean);
      klass = c ? `${c[1]}학년 ${c[2]}반` : '';
      kind = (AREA_OF_TITLE.find(([re]) => re.test(title.replace(/\s/g, ''))) || [null, ''])[1];
    }

    // 글자를 가장 작은 칸에 넣는다.
    for (const it of items) {
      const mx = it.x + it.w / 2, my = it.y - it.fs * 0.35;
      let best = null;
      for (const r of cells) {
        if (mx >= r.x0 - 0.5 && mx <= r.x1 + 0.5 && my >= r.y0 - 0.5 && my <= r.y1 + 0.5) {
          if (!best || (r.x1 - r.x0) * (r.y1 - r.y0) < (best.x1 - best.x0) * (best.y1 - best.y0)) best = r;
        }
      }
      if (best) best.items.push(it);
    }
    cells.forEach(c => { c.text = cellLines(c.items).map(l => l.text).join('').replace(/\s/g, ''); });

    // 머리글: '번호' 칸의 아래쪽까지가 머리글이다.
    const numHead = cells.find(c => c.text === '번호');
    if (!numHead) continue;
    const headBottom = numHead.y1;
    const heads = cells.filter(c => c.y1 <= headBottom + 1 && c.y0 >= numHead.y0 - 40 && c.text);
    const leaves = heads.filter(h => Math.abs(h.y1 - headBottom) < 1.5).sort((a, b) => a.x0 - b.x0);
    if (leaves.length < 2) continue;
    const contentCol = leaves.find(h => /특기사항|종합의견|독서활동/.test(h.text)) || leaves[leaves.length - 1];
    const cols = leaves.map(h => ({ name: h.text, x0: h.x0, x1: h.x1, content: h === contentCol }));
    const colOf = (c) => cols.find(col => Math.abs(col.x0 - c.x0) < 2 && Math.abs(col.x1 - c.x1) < 2);
    const data = cells.filter(c => c.y0 >= headBottom - 1 && colOf(c));
    const contentCells = data.filter(c => colOf(c).content).sort((a, b) => a.y0 - b.y0);

    // 이 쪽의 내용 칸에서 가장 길게 찬 줄의 끝을 오른쪽 끝으로 본다.
    const allLines = contentCells.flatMap(cc => cellLines(cc.items));
    const rightEdge = allLines.length ? Math.max(...allLines.map(l => l.x1)) : 0;
    contentCells.forEach((cc, idx) => {
      const mid = (cc.y0 + cc.y1) / 2;
      const meta = {};
      cols.filter(c => !c.content).forEach(col => {
        const cell = data.find(d => colOf(d) === col && d.y0 <= mid && d.y1 >= mid);
        meta[col.name] = cell ? cellLines(cell.items).map(l => l.text).join(' ').trim() : '';
      });
      const lines = cellLines(cc.items);
      const text = lines.length ? joinLines(lines, Math.min(rightEdge, cc.x1), lines.length ? Math.min(...lines.map(l => l.x0)) : null) : '';
      const right = Math.min(rightEdge, cc.x1);
      const last = lines[lines.length - 1];
      const tail = last ? { room: right - last.x1, fs: last.fs } : null;
      const prev = records[records.length - 1];
      // 쪽이 바뀌며 이어지는 칸: 쪽의 첫 칸이고 정보 칸(번호, 이름, 영역 등)이 앞 쪽의 마지막 기록과 같거나 비어 있다.
      // 나이스는 다음 쪽에 번호와 이름을 다시 찍으므로, 앞 기록이 마침표 없이 끊겼거나 이 칸이 문장 중간에서 시작하면 이어 붙인다.
      if (idx === 0 && prev && p === prev.page + 1 && text) {
        const keys = Object.keys(meta);
        const same = keys.every(k => !meta[k] || !prev.meta[k] || meta[k] === prev.meta[k]);
        const blanks = keys.some(k => !meta[k] && prev.meta[k]);
        const cut = !/[.]\s*$/.test(prev.text) && !/\([^()]*(?:자율\s*동아리|방과후학교\s*스포츠\s*클럽|청소년\s*단체)[^()]*\)[^()]*$/.test(prev.text);
        const midStart = /^[을를은는의에과와로도이가며고서었았였게]/.test(text);
        if (same && (blanks || cut || midStart)) {
          const sp = prev.tail ? needBreakSpace(prev.text, prev.tail.room, text, prev.tail.fs) : !/[가-힣]$/.test(prev.text);
          prev.text = (prev.text + (sp ? ' ' : '') + text).replace(/^\s+/, '');
          prev.page = p;
          prev.tail = tail;
          prev.continued = true;
          return;
        }
      }
      records.push({ page: p, meta, text, kind, tail });
    });
  }
  if (!kind) warn = '어떤 영역의 PDF인지 알아보지 못했습니다. 나이스 학생부 항목별 조회에서 저장한 PDF인지 확인해 주세요.';
  // 정보 칸이 비어 있는 기록은 앞 기록의 값을 이어받는다(여러 줄을 차지하는 과목, 번호, 이름 칸).
  for (let i = 1; i < records.length; i++) {
    for (const k of Object.keys(records[i].meta)) {
      if (!records[i].meta[k] && records[i - 1].meta[k] && /과목|번호|성명|영역/.test(k)) records[i].meta[k] = records[i - 1].meta[k];
    }
  }
  return { name: file.name, title, klass, kind, records: records.filter(r => r.text.trim()), warn };
}

// ---------- 2. 점검 ----------
function pdfRecordArea(rec) {
  if (rec.kind === 'seteuk') return '교과 세특';
  if (rec.kind === 'haeng') return '행동특성 및 종합의견';
  if (rec.kind === 'jujae') return '자유학기 주제선택';
  if (rec.kind === 'changche') {
    const a = (rec.meta['영역'] || '').replace(/\s/g, '');
    if (/동아리/.test(a)) return '동아리활동';
    if (/진로/.test(a)) return '진로활동';
    return '자율·자치활동';
  }
  return '독서활동';
}
function pdfRecordLimit(area) {
  return { '교과 세특': 1500, '자율·자치활동': 1500, '동아리활동': 1500, '진로활동': 1500, '행동특성 및 종합의견': 900, '자유학기 주제선택': 3000 }[area] || 0;
}

function bookEntries(text) {
  const out = [];
  let depth = 0, start = 0;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (ch === '(') depth++;
    else if (ch === ')') depth = Math.max(0, depth - 1);
    else if (ch === ',' && depth === 0) { out.push([start, i]); start = i + 1; }
  }
  out.push([start, text.length]);
  return out.map(([s, e]) => {
    let a = s, b = e;
    while (a < b && text[a] === ' ') a++;
    while (b > a && text[b - 1] === ' ') b--;
    return { start: a, end: b, s: text.slice(a, b) };
  }).filter(x => x.s);
}

function pdfExtraIssues(text, area) {
  const iss = [];
  const add = (start, end, category, severity, suggestion) => iss.push({ start, end, word: text.slice(start, end), rule: { id: 'pdf-' + category, category, severity, reason: suggestion, suggestion } });
  let m;
  const dbl = / {2,}/g;
  while ((m = dbl.exec(text))) add(m.index, m.index + m[0].length, '두 칸 띄어쓰기', 'critical', '빈칸을 한 칸만 남기세요.');
  const sp = / +(?=[.,])/g;
  while ((m = sp.exec(text))) add(m.index, m.index + m[0].length, '문장 부호 앞 띄어쓰기', 'warn', '마침표와 쉼표 앞의 빈칸을 지우세요.');
  // 괄호 짝
  let depth = 0, openAt = -1;
  for (let i = 0; i < text.length; i++) {
    if (text[i] === '(') { if (!depth) openAt = i; depth++; }
    else if (text[i] === ')') {
      if (!depth) { add(i, i + 1, '괄호 짝이 맞지 않음', 'critical', '여는 괄호 없이 닫는 괄호가 있습니다.'); continue; }
      depth--;
    }
  }
  if (depth > 0) add(openAt, Math.min(text.length, openAt + 30), '괄호 짝이 맞지 않음', 'critical', "닫는 괄호 ')'가 빠졌습니다. 임원 기간 등 괄호를 닫아 주세요.");
  if (area === '독서활동') {
    for (const b of bookEntries(text)) {
      const sAt = b.s.search(/\s\(/);
      if (sAt >= 0) add(b.start + sAt, b.start + sAt + 2, '도서명과 괄호 사이 띄어쓰기', 'warn', "'도서명(저자)'처럼 괄호 앞을 붙여 쓰세요.");
      if (!/\([^()]+\)\s*$/.test(b.s)) add(b.start, b.end, '저자 표기 없음', 'critical', "'도서명(저자)' 형식으로 저자를 괄호 안에 적으세요.");
      const ed = b.s.match(/\((?:[^()]*(?:판|본|북|에디션|리커버|양장|세트|특별|기념|합본|개정)[^()]*)\)/);
      if (ed) add(b.start + ed.index, b.start + ed.index + ed[0].length, '판본·부가 정보', 'warn', '판본이나 표지 같은 부가 정보는 빼고 도서명(저자)만 적으세요.');
    }
    if (/\.\s*$/.test(text)) add(text.length - 1, text.length, '독서활동 마침표', 'warn', '독서활동은 도서명(저자) 목록이라 끝에 마침표를 찍지 않습니다.');
  } else if (text.trim() && !/[.]\s*$/.test(text)
    // 자율동아리 소개, 방과후학교스포츠클럽·청소년단체 이름으로 끝나면 마침표를 찍지 않는다.
    && !/\([^()]*(?:자율\s*동아리|방과후학교\s*스포츠\s*클럽|청소년\s*단체)[^()]*\)[^()]*$/.test(text)) {
    const t = text.replace(/\s+$/, '');
    add(Math.max(0, t.length - 1), t.length, '문장 끝 마침표 없음', 'warn', '문장을 마침표로 끝내세요.');
  }
  return iss;
}

const PDF_SKIP_RULES = new Set(['middleDot', 'quotes']);

// 스포츠클럽 특기사항은 강사가 매일 나오지 않아 체육부에서 일괄 수정한다. 학년별로 요청할 선생님.
const SPORTS_FIX_CONTACT = { 1: '최광호', 2: '조중연', 3: '최광호' };
function sportsFixWho(grade) {
  return SPORTS_FIX_CONTACT[grade] ? `${grade}학년 담당 ${SPORTS_FIX_CONTACT[grade]} 선생님` : '1학년과 3학년은 최광호 선생님, 2학년은 조중연 선생님';
}
// 동아리 기록에서 '(클럽명: …스포츠클럽)'으로 시작하는 부분 안에 고칠 곳이 있는지 본다.
function sportsClubIssue(rec) {
  if (rec.area !== '동아리활동' || !/스포츠\s*클럽/.test(rec.body)) return false;
  const heads = [];
  const re = /(?:^|[.]\s*)(\([^()]*\))/g;
  let m;
  while ((m = re.exec(rec.body))) heads.push({ at: m.index + m[0].length - m[1].length, sports: /스포츠\s*클럽/.test(m[1]) });
  if (!heads.length) return false;
  return rec.issues.some(i => {
    let h = null;
    for (const x of heads) if (x.at <= i.start) h = x;
    return h ? h.sports : false;
  }) || (rec.over && heads.some(h => h.sports));
}

function checkPdfRecord(rec) {
  const area = pdfRecordArea(rec);
  // 희망분야 줄은 따로 떼어 본다.
  let body = rec.text;
  const hope = body.match(/\s*희망분야\s*(.*)$/);
  if (hope && area === '진로활동') { rec.hope = hope[1].trim(); body = body.slice(0, hope.index); }
  rec.body = body;
  rec.area = area;
  // PDF 점검에서는 가운뎃점과 따옴표는 잡지 않는다.
  const base = area === '독서활동' ? [] : analyzeText(body, area).matches.filter(m => !PDF_SKIP_RULES.has(m.rule.id));
  const all = [...base, ...pdfExtraIssues(body, area), ...(rec.aiIssues || [])];
  all.sort((a, b) => a.start - b.start || (a.rule.severity === 'critical' ? -1 : 1));
  rec.issues = all;
  const limit = pdfRecordLimit(area);
  rec.bytes = calculateNeisBytes(body);
  rec.limit = limit;
  rec.over = limit && rec.bytes > limit;
  rec.sportsFix = sportsClubIssue(rec);
  return rec;
}

// 여러 학생에게 똑같이 들어간 문장을 찾는다(같은 영역·과목 안에서).
function markDuplicateSentences(records) {
  const groups = {};
  records.forEach(r => {
    if (r.area === '독서활동') return;
    const g = r.area + '|' + (r.meta['과목'] || r.meta['영역'] || '');
    (groups[g] = groups[g] || []).push(r);
  });
  Object.values(groups).forEach(list => {
    const seen = {};
    list.forEach(r => {
      const who = r.meta['번호'] + r.meta['성명'];
      const re = /[^.]+\./g;
      let m;
      while ((m = re.exec(r.body))) {
        const s = m[0].trim();
        if (s.replace(/\s/g, '').length < 25) continue;
        (seen[s] = seen[s] || []).push({ r, who, start: m.index + (m[0].length - m[0].trimStart().length), end: m.index + m[0].length });
      }
    });
    Object.values(seen).forEach(arr => {
      const people = new Set(arr.map(a => a.who));
      if (people.size < 2) return;
      arr.forEach(a => {
        const others = [...people].filter(w => w !== a.who).length;
        a.r.issues.push({ start: a.start, end: a.end, word: a.r.body.slice(a.start, a.end), rule: { id: 'pdf-dup', category: '여러 학생에게 같은 문장', severity: 'warn', reason: `다른 학생 ${others}명에게도 같은 문장이 있습니다.`, suggestion: `다른 학생 ${others}명에게도 똑같이 들어간 문장입니다. 학생마다 관찰한 모습이 드러나게 고쳐 주세요.` } });
      });
    });
  });
  records.forEach(r => r.issues.sort((a, b) => a.start - b.start));
}

// ---------- 3. 화면 ----------
const pdfState = { files: [], onlyIssues: true, showPast: false, aiRunning: null };

function pdfHighlight(text, issues) {
  const marks = [];
  let last = 0;
  issues.slice().sort((a, b) => a.start - b.start || (b.end - b.start) - (a.end - a.start)).forEach(it => {
    if (it.start >= last && it.end > it.start) { marks.push(it); last = it.end; }
  });
  let html = '', pos = 0;
  marks.forEach(it => {
    html += escapeHtml(text.slice(pos, it.start));
    const cls = markClass(it.rule.severity);
    const word = text.slice(it.start, it.end);
    const shown = /^ +$/.test(word) ? word.replace(/ /g, '␣') : escapeHtml(word);
    html += `<mark class="${cls}" title="${escapeHtml(it.rule.category)}">${shown}</mark>`;
    pos = it.end;
  });
  return html + escapeHtml(text.slice(pos));
}

function pdfRecordLabel(r) {
  const m = r.meta;
  const parts = [];
  if (m['과목']) parts.push(m['과목']);
  if (m['과목또는영역']) parts.push(m['과목또는영역']);
  if (m['영역']) parts.push(m['영역']);
  if (m['학년']) parts.push(`${m['학년']}학년`);
  if (m['학기']) parts.push(`${m['학기']}학기`);
  return { who: `${m['번호'] || '?'}번 ${m['성명'] || ''}`.trim(), what: parts.join(' · ') };
}

function pdfIsPast(file, r) {
  const g = Number((file.klass.match(/(\d)학년/) || [])[1]);
  const rg = Number(r.meta['학년']);
  return g && rg && rg < g;
}

function renderPdfResults() {
  const box = document.getElementById('pdfResults');
  if (!box) return;
  if (!pdfState.files.length) { box.innerHTML = ''; document.getElementById('pdfSummary').innerHTML = ''; return; }
  let total = 0, withIssue = 0, crit = 0, warn = 0, rec = 0;
  const fileHtml = pdfState.files.map((f, fi) => {
    if (f.error) return `<div class="pouch-card rounded-3xl bg-white p-5"><div class="font-display">${escapeHtml(f.name)}</div><p class="text-sm text-red-700 mt-1">${escapeHtml(f.error)}</p></div>`;
    const recs = f.records.filter(r => pdfState.showPast || !pdfIsPast(f, r));
    const shown = recs.filter(r => !pdfState.onlyIssues || r.issues.length || r.over);
    recs.forEach(r => {
      total++;
      if (r.issues.length || r.over) withIssue++;
      r.issues.forEach(i => { if (i.rule.severity === 'critical') crit++; else if (i.rule.severity === 'warn') warn++; else rec++; });
      if (r.over) crit++;
    });
    const hidden = f.records.length - recs.length;
    const fileGrade = Number((f.klass.match(/(\d)학년/) || [])[1]);
    const sportsN = recs.filter(r => r.sportsFix).length;
    const sportsNote = sportsN ? `<div class="rounded-2xl border-2 border-ink bg-mintPouch p-3 text-xs sm:text-sm leading-relaxed">🏃 <strong>스포츠클럽 특기사항에서 고칠 곳 ${sportsN}건</strong><br/>스포츠클럽 강사분들이 매일 나오시지 않아 수정은 체육부에서 일괄로 합니다. 직접 고치지 말고 <strong>${escapeHtml(sportsFixWho(fileGrade))}</strong>께 수정을 요청하세요.</div>` : '';
    return `
      <div class="pouch-card rounded-3xl bg-white p-5 space-y-3">
        <div class="flex flex-wrap items-center justify-between gap-2">
          <div class="font-display text-lg">📄 ${escapeHtml(f.title || f.name)} <span class="font-sans text-xs text-neutral-500">${escapeHtml(f.klass)} · 기록 ${recs.length}개${hidden ? ` (지난 학년 ${hidden}개 숨김)` : ''}</span></div>
          <button type="button" onclick="removePdfFile(${fi})" class="pouch-btn bg-white px-3 py-1 rounded-xl font-display text-xs">이 파일 빼기</button>
        </div>
        ${f.warn ? `<p class="text-sm text-red-700">${escapeHtml(f.warn)}</p>` : ''}
        ${sportsNote}
        ${shown.length ? shown.map(r => pdfRecordCard(r, fileGrade)).join('')
          : !recs.length && hidden ? `<p class="text-sm text-red-700 font-bold">이 파일에는 올해 학년 기록이 비어 있고 지난 학년 기록만 있습니다. 지난 학년 기록을 보려면 위의 '지난 학년 기록도 보기'를 켜 주세요.</p>`
          : `<p class="text-sm text-emerald-800 font-bold">✅ 고칠 곳을 찾지 못했습니다.</p>`}
      </div>`;
  }).join('');
  document.getElementById('pdfSummary').innerHTML = `
    <span class="px-3 py-1 rounded-xl bg-white border-2 border-ink font-bold">파일 ${pdfState.files.length}개</span>
    <span class="px-3 py-1 rounded-xl bg-white border-2 border-ink font-bold">기록 ${total}개</span>
    <span class="px-3 py-1 rounded-xl bg-butterPouch border-2 border-ink font-bold">고칠 곳이 있는 기록 ${withIssue}개</span>
    <span class="px-3 py-1 rounded-xl bg-red-100 border-2 border-red-500 text-red-800 font-bold">꼭 고칠 곳 ${crit}</span>
    <span class="px-3 py-1 rounded-xl bg-amber-100 border-2 border-amber-500 text-amber-800 font-bold">확인할 곳 ${warn}</span>
    <span class="px-3 py-1 rounded-xl bg-sky-100 border-2 border-sky-500 text-sky-800 font-bold">권장 ${rec}</span>`;
  box.innerHTML = fileHtml;
}

function pdfRecordCard(r, fileGrade) {
  const { who, what } = pdfRecordLabel(r);
  const groups = {};
  r.issues.forEach(i => {
    const k = i.rule.category;
    if (!groups[k]) groups[k] = { rule: i.rule, words: [] };
    const w = /^ +$/.test(i.word) ? '␣'.repeat(i.word.length) : i.word;
    if (!groups[k].words.includes(w)) groups[k].words.push(w);
  });
  const list = Object.values(groups).map(g => `
    <li class="flex gap-2"><span class="shrink-0 px-1.5 rounded ${g.rule.severity === 'critical' ? 'bg-red-600 text-white' : g.rule.severity === 'recommend' ? 'bg-sky-600 text-white' : 'bg-amber-300'} text-[11px] font-bold h-fit">${g.rule.severity === 'critical' ? '고침' : g.rule.severity === 'recommend' ? '권장' : '확인'}</span>
    <span>${g.rule.severity === 'recommend' ? '' : `<strong>${escapeHtml(g.rule.category)}</strong>`} ${g.words.slice(0, 6).map(w => `'${escapeHtml(w.length > 40 ? w.slice(0, 40) + '…' : w)}'`).join(', ')}<br/><span class="text-neutral-600">${escapeHtml(g.rule.suggestion || '')}</span></span></li>`).join('');
  return `
    <div class="rounded-2xl border-2 border-ink ${r.issues.some(i => i.rule.severity === 'critical') || r.over ? 'bg-red-50' : r.issues.some(i => i.rule.severity === 'warn') ? 'bg-cream' : 'bg-white'} p-3.5 space-y-2">
      <div class="flex flex-wrap items-center justify-between gap-2 text-sm">
        <span class="font-display">${escapeHtml(who)} <span class="font-sans text-neutral-600">${escapeHtml(what)}</span></span>
        ${r.limit ? `<span class="text-xs font-bold ${r.over ? 'text-red-700' : 'text-neutral-500'}">${r.bytes.toLocaleString()} / ${r.limit.toLocaleString()} Byte${r.over ? ' 초과' : ''}</span>` : ''}
      </div>
      <div class="text-xs sm:text-sm leading-relaxed whitespace-pre-wrap break-words bg-white border border-neutral-300 rounded-xl p-2.5">${pdfHighlight(r.body, r.issues)}</div>
      ${r.hope ? `<div class="text-xs text-neutral-600">희망분야: ${escapeHtml(r.hope)}</div>` : ''}
      ${list ? `<ul class="text-xs sm:text-sm space-y-1">${list}</ul>` : ''}
      ${r.sportsFix ? `<div class="rounded-xl bg-mintPouch border-2 border-ink px-3 py-2 text-xs sm:text-sm">🏃 스포츠클럽 부분은 체육부에서 일괄 수정합니다. <strong>${escapeHtml(sportsFixWho(Number(r.meta['학년']) || fileGrade))}</strong>께 수정을 요청하세요.</div>` : ''}
    </div>`;
}

async function handlePdfFiles(fileList) {
  const files = Array.from(fileList || []).filter(f => /\.pdf$/i.test(f.name) || f.type === 'application/pdf');
  if (!files.length) return showToast('PDF 파일을 넣어 주세요.', 'error');
  const status = document.getElementById('pdfStatus');
  for (const f of files) {
    try {
      status.textContent = `${f.name} 읽는 중…`;
      const parsed = await parseNeisPdf(f, (p, n) => { status.textContent = `${f.name} 읽는 중… (${p}/${n}쪽)`; });
      parsed.records.forEach(checkPdfRecord);
      markDuplicateSentences(parsed.records);
      if (!parsed.records.length && !parsed.warn) parsed.warn = '표에서 기록을 찾지 못했습니다. 나이스 학생부 항목별 조회에서 저장한 PDF인지 확인해 주세요.';
      pdfState.files.push(parsed);
    } catch (err) {
      console.error(err);
      pdfState.files.push({ name: f.name, error: 'PDF를 읽지 못했습니다. 나이스에서 저장한 PDF인지 확인해 주세요. (' + (err.message || err) + ')', records: [] });
    }
  }
  status.textContent = '';
  document.getElementById('pdfFileInput').value = '';
  renderPdfResults();
}

function removePdfFile(i) {
  pdfState.files.splice(i, 1);
  renderPdfResults();
}

function clearPdfFiles() {
  if (pdfState.aiRunning) pdfState.aiRunning.abort();
  pdfState.files = [];
  renderPdfResults();
  showToast('올린 파일을 모두 지웠습니다. 브라우저에도 남지 않습니다.');
}

function setPdfFilter(key, val) {
  pdfState[key] = val;
  renderPdfResults();
}

// ---------- 4. AI 맞춤법 (이름·번호를 빼고 문장만 보낸다) ----------
async function runPdfAiSpell() {
  if (pdfState.aiRunning) { pdfState.aiRunning.abort(); return; }
  const recs = pdfState.files.flatMap(f => (f.records || []).filter(r => r.area !== '독서활동' && (pdfState.showPast || !pdfIsPast(f, r))));
  if (!recs.length) return showToast('먼저 PDF를 올려 주세요.', 'error');
  if (aiBusy) return showToast('다른 AI 작업이 진행 중입니다. 끝난 뒤 다시 눌러 주세요.', 'error');
  if (aiState.status === 'offline') return showToast('AI 서버가 아직 연결되지 않았습니다.', 'error');
  if (aiState.codeRequired && !getAccessCode()) {
    showToast('AI를 쓰려면 접근 코드를 먼저 입력해 주세요.', 'error');
    return openSettingsModal();
  }
  // 같은 문장이 여러 번 나가지 않게 묶고 한 번에 3,500자 안쪽으로 나눈다.
  const batches = [];
  let cur = [], len = 0;
  recs.forEach(r => {
    const t = r.body.trim();
    if (!t) return;
    if (len + t.length > 3500 && cur.length) { batches.push(cur); cur = []; len = 0; }
    cur.push(r); len += t.length + 2;
  });
  if (cur.length) batches.push(cur);

  const btn = document.getElementById('pdfAiBtn');
  const status = document.getElementById('pdfStatus');
  const controller = new AbortController();
  pdfState.aiRunning = controller;
  aiBusy = { controller, key: 'pdf' };
  btn.textContent = '⏹ AI 맞춤법 검사 멈추기';
  recs.forEach(r => { r.aiIssues = []; });
  let found = 0;
  try {
    for (let b = 0; b < batches.length; b++) {
      status.textContent = `AI 맞춤법 검사 중… (${b + 1}/${batches.length}) 이름과 번호는 보내지 않습니다.`;
      const text = [...new Set(batches[b].map(r => r.body.trim()))].join('\n\n');
      let out = '';
      await streamAI({ action: 'spell', text }, controller.signal, (chunk) => { out += chunk; });
      out.split('\n').map(l => l.split('||').map(p => cleanAiText(p)))
        .filter(p => p.length >= 2 && p[0] && p[1] && p[0] !== p[1])
        .forEach(([wrong, right, help]) => {
          batches[b].forEach(r => {
            let at = r.body.indexOf(wrong);
            while (at >= 0) {
              r.aiIssues.push({ start: at, end: at + wrong.length, word: wrong, rule: { id: 'pdf-ai', category: 'AI 맞춤법', severity: 'warn', reason: help || '', suggestion: `'${wrong}' → '${right}'${help ? ` (${help})` : ''}` } });
              found++;
              at = r.body.indexOf(wrong, at + wrong.length);
            }
          });
        });
    }
    showToast(found ? `AI가 맞춤법 오류 후보 ${found}곳을 찾았습니다.` : 'AI가 맞춤법 오류를 찾지 못했습니다.');
  } catch (err) {
    if (err.name === 'AbortError') showToast('AI 맞춤법 검사를 멈췄습니다. 그때까지 찾은 것만 표시합니다.');
    else if (err.status === 401) { showToast('접근 코드가 올바르지 않습니다. 다시 입력해 주세요.', 'error'); openSettingsModal(); }
    else showToast(err.message || 'AI 맞춤법 검사 중 오류가 발생했습니다.', 'error');
  } finally {
    pdfState.aiRunning = null;
    aiBusy = null;
    btn.textContent = '🔤 AI 맞춤법 검사 (이름·번호 빼고 문장만 보냄)';
    status.textContent = '';
    pdfState.files.forEach(f => { (f.records || []).forEach(checkPdfRecord); markDuplicateSentences(f.records || []); });
    renderPdfResults();
  }
}

function initPdfDrop() {
  const zone = document.getElementById('pdfDrop');
  if (!zone || zone.dataset.ready) return;
  zone.dataset.ready = '1';
  ['dragenter', 'dragover'].forEach(ev => zone.addEventListener(ev, e => { e.preventDefault(); zone.classList.add('bg-butterPouch'); }));
  ['dragleave', 'drop'].forEach(ev => zone.addEventListener(ev, e => { e.preventDefault(); zone.classList.remove('bg-butterPouch'); }));
  zone.addEventListener('drop', e => handlePdfFiles(e.dataTransfer.files));
}
