// /api/book : 국립중앙도서관 ISBN 서지정보 검색을 대신 호출한다.
// 인증키(NL_CERT_KEY)는 서버에만 두고, 브라우저에는 제목·저자·발행처·ISBN만 돌려준다.
// 독서활동상황에는 ISBN에 등재된 도서만 입력할 수 있어 이 목록에서 찾아 '도서명(저자)'로 적는다.

const NL_URL = "https://www.nl.go.kr/seoji/SearchApi.do";
const FIELDS = { title: "title", author: "author", isbn: "isbn" };
const WINDOW_MS = 60_000;
const hits = new Map();

function allow(key, max) {
  const now = Date.now();
  const list = (hits.get(key) || []).filter((t) => now - t < WINDOW_MS);
  if (list.length >= max) return false;
  list.push(now);
  hits.set(key, list);
  if (hits.size > 5000) hits.clear();
  return true;
}

function json(status, body) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" },
  });
}

function accessOk(request, env) {
  const codes = (env.ACCESS_CODES || "").split(",").map((s) => s.trim()).filter(Boolean);
  if (codes.length === 0) return true;
  return codes.includes((request.headers.get("x-access-code") || "").trim());
}

const pick = (doc, ...names) => {
  for (const n of names) {
    const v = doc[n];
    if (typeof v === "string" && v.trim()) return v.trim();
  }
  return "";
};

export async function onBookGet({ request, env }) {
  const origin = request.headers.get("origin");
  if (origin && origin !== new URL(request.url).origin) return json(403, { error: "허용되지 않은 출처입니다." });
  if (!accessOk(request, env)) return json(401, { error: "접속 코드가 올바르지 않습니다. 오른쪽 위 설정에서 접속 코드를 입력해 주세요." });
  if (!env.NL_CERT_KEY) return json(503, { error: "도서 검색 인증키가 아직 등록되지 않았습니다. 관리자에게 알려 주세요." });

  const ip = request.headers.get("cf-connecting-ip") || "unknown";
  if (!allow(ip, 120)) return json(429, { error: "검색이 너무 잦습니다. 잠시 뒤에 다시 해 주세요." });

  const url = new URL(request.url);
  const q = (url.searchParams.get("q") || "").trim().slice(0, 80);
  const by = FIELDS[url.searchParams.get("by")] || "title";
  const page = Math.min(Math.max(parseInt(url.searchParams.get("page"), 10) || 1, 1), 20);
  if (q.length < 2) return json(400, { error: "검색어를 두 글자 이상 입력해 주세요." });

  const api = new URL(NL_URL);
  api.searchParams.set("cert_key", env.NL_CERT_KEY);
  api.searchParams.set("result_style", "json");
  api.searchParams.set("page_no", String(page));
  api.searchParams.set("page_size", "20");
  api.searchParams.set(by, by === "isbn" ? q.replace(/[^0-9Xx]/g, "") : q);

  let data;
  try {
    const res = await fetch(api, { headers: { accept: "application/json" }, signal: AbortSignal.timeout(12_000) });
    if (!res.ok) return json(502, { error: `국립중앙도서관 검색 서버가 응답하지 않습니다. (${res.status})` });
    data = JSON.parse(await res.text());
  } catch {
    return json(502, { error: "국립중앙도서관 검색 결과를 읽지 못했습니다. 잠시 뒤에 다시 해 주세요." });
  }

  // 인증키 오류 등은 docs 없이 오류 항목만 온다.
  if (!Array.isArray(data.docs)) {
    const msg = pick(data, "ERR_MESSAGE", "err_message", "MESSAGE", "message");
    if (msg || data.ERR_CODE || data.RESULT === "ERROR") {
      return json(502, { error: "국립중앙도서관이 검색을 받아 주지 않았습니다. 인증키를 확인해 주세요." });
    }
    return json(200, { total: 0, page, items: [] });
  }

  const items = data.docs.map((d) => ({
    title: pick(d, "TITLE"),
    vol: pick(d, "VOL"),
    author: pick(d, "AUTHOR"),
    publisher: pick(d, "PUBLISHER"),
    isbn: pick(d, "EA_ISBN", "SET_ISBN"),
    date: pick(d, "PUBLISH_PREDATE", "REAL_PUBLISH_DATE"),
  })).filter((b) => b.title);

  return json(200, { total: Number(data.TOTAL_COUNT) || items.length, page, items });
}
