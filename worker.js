// Cloudflare Workers 진입점.
// /api/ai 요청은 Claude 서버 함수로, /api/book 요청은 국립중앙도서관 도서 검색으로 보내고
// 나머지는 docs/ 의 정적 파일을 그대로 돌려준다.
import { onRequestGet, onRequestOptions, onRequestPost } from "./functions/api/ai.js";
import { onBookGet } from "./functions/api/book.js";

const HANDLERS = { GET: onRequestGet, POST: onRequestPost, OPTIONS: onRequestOptions };

export default {
  async fetch(request, env) {
    const { pathname } = new URL(request.url);
    if (pathname === "/api/ai") {
      const handler = HANDLERS[request.method];
      if (!handler) return new Response("Method Not Allowed", { status: 405, headers: { allow: "GET, POST, OPTIONS" } });
      return handler({ request, env });
    }
    if (pathname === "/api/book") {
      if (request.method !== "GET") return new Response("Method Not Allowed", { status: 405, headers: { allow: "GET" } });
      return onBookGet({ request, env });
    }
    return env.ASSETS.fetch(request);
  },
};
