// /api/book : 도서 검색을 대신 호출한다. 키는 서버에만 두고 브라우저에는 제목·저자·발행처·ISBN만 돌려준다.
//   KAKAO_REST_KEY 가 있으면 카카오 책 검색을 쓰고, 카카오에 책이 없거나 오류가 나면 NL_CERT_KEY 로 국립중앙도서관 ISBN 서지정보에서 한 번 더 찾는다.
//   KAKAO_REST_KEY 가 없으면 국립중앙도서관만 쓴다. 다음 쪽은 src=nl 로 같은 곳에서 이어 찾는다.
//   BOOK_SOURCE 를 "nl" 로 두면 두 키가 다 있어도 국립중앙도서관을 쓴다.
// 독서활동상황에는 ISBN에 등재된 도서만 입력할 수 있어 이 목록에서 찾아 '도서명(저자)'로 적는다.

const NL_URL = "https://www.nl.go.kr/seoji/SearchApi.do";
const FIELDS = { title: "title", author: "author", isbn: "isbn" };
const KAKAO_URL = "https://dapi.kakao.com/v3/search/book";
const KAKAO_TARGET = { title: "title", author: "person", isbn: "isbn" };

// 카카오 책 검색: documents[{title, authors[], translators[], publisher, isbn("10자리 13자리"), datetime}]
async function searchKakao(env, q, by, page) {
  const api = new URL(KAKAO_URL);
  api.searchParams.set("query", by === "isbn" ? q.replace(/[^0-9Xx]/g, "") : q);
  api.searchParams.set("target", KAKAO_TARGET[by]);
  api.searchParams.set("page", String(page));
  api.searchParams.set("size", "20");
  let data;
  try {
    const res = await fetch(api, {
      headers: { authorization: `KakaoAK ${env.KAKAO_REST_KEY}`, accept: "application/json" },
      signal: AbortSignal.timeout(12_000),
    });
    if (res.status === 401 || res.status === 403) return json(502, { error: "카카오가 검색을 받아 주지 않았습니다. 키와 앱 설정을 확인해 주세요." });
    if (res.status === 429) return json(429, { error: "오늘 쓸 수 있는 검색 횟수를 넘었습니다. 내일 다시 해 주세요." });
    if (!res.ok) return json(502, { error: `카카오 검색 서버가 응답하지 않습니다. (${res.status})` });
    data = await res.json();
  } catch {
    return json(502, { error: "카카오 검색 결과를 읽지 못했습니다. 잠시 뒤에 다시 해 주세요." });
  }
  const docs = Array.isArray(data.documents) ? data.documents : [];
  const items = docs.map((d) => {
    const isbns = String(d.isbn || "").split(/\s+/).filter(Boolean);
    return {
      title: String(d.title || "").trim(),
      vol: "",
      author: (Array.isArray(d.authors) ? d.authors : []).join(", "),
      publisher: String(d.publisher || "").trim(),
      isbn: isbns.find((x) => x.length === 13) || isbns[0] || "",
      date: String(d.datetime || "").slice(0, 10).replace(/-/g, ""),
    };
  }).filter((b) => b.title && b.isbn);
  const total = Number(data.meta && data.meta.pageable_count) || items.length;
  return json(200, { total, page, items, source: "kakao" });
}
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
  const useKakao = Boolean(env.KAKAO_REST_KEY) && !(env.BOOK_SOURCE === "nl" && env.NL_CERT_KEY);
  if (!useKakao && !env.NL_CERT_KEY) return json(503, { error: "도서 검색 인증키가 아직 등록되지 않았습니다. 관리자에게 알려 주세요." });

  const ip = request.headers.get("cf-connecting-ip") || "unknown";
  if (!allow(ip, 120)) return json(429, { error: "검색이 너무 잦습니다. 잠시 뒤에 다시 해 주세요." });

  const url = new URL(request.url);
  const q = (url.searchParams.get("q") || "").trim().slice(0, 80);
  const by = FIELDS[url.searchParams.get("by")] || "title";
  const page = Math.min(Math.max(parseInt(url.searchParams.get("page"), 10) || 1, 1), 20);
  if (q.length < 2) return json(400, { error: "검색어를 두 글자 이상 입력해 주세요." });
  if (!useKakao) return searchNl(env, q, by, page);
  if (env.NL_CERT_KEY && url.searchParams.get("src") === "nl") return searchNl(env, q, by, page);

  const first = await searchKakao(env, q, by, page);
  if (!env.NL_CERT_KEY || page > 1) return first;
  if (first.ok && (await first.clone().json()).items.length) return first;
  const second = await searchNl(env, q, by, page);
  // 국립중앙도서관에도 없거나 오류이면 카카오의 답을 그대로 보여 준다.
  return second.ok && (!first.ok || (await second.clone().json()).items.length) ? second : first;
}

async function searchNl(env, q, by, page) {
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
    return json(200, { total: 0, page, items: [], source: "nl" });
  }

  const items = data.docs.map((d) => ({
    title: pick(d, "TITLE"),
    vol: pick(d, "VOL"),
    author: pick(d, "AUTHOR"),
    publisher: pick(d, "PUBLISHER"),
    isbn: pick(d, "EA_ISBN", "SET_ISBN"),
    date: pick(d, "PUBLISH_PREDATE", "REAL_PUBLISH_DATE"),
  })).filter((b) => b.title);

  return json(200, { total: Number(data.TOTAL_COUNT) || items.length, page, items, source: "nl" });
}
