"""로컬 화면 확인용 개발 서버 (Node 없이 실행).

docs/ 폴더를 제공하고, /api/ai 는 실제 Claude 대신 가짜(목업) 응답을 글자 단위로 흘려보낸다.
실제 AI 호출은 Cloudflare Workers에 배포한 뒤(또는 `npx wrangler dev`)에서 동작한다.

    python dev_server.py        # http://localhost:8791
"""
import json
import sys
import time
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

DOCS = Path(__file__).resolve().parent / "docs"
PORT = int(sys.argv[1]) if len(sys.argv) > 1 else 8791

MOCK_DRAFT = (
    "주장하는 글쓰기 단원에서 학교 내 분리배출 실태를 직접 조사하고 통계 자료를 근거로 제시하여 "
    "설득력 있는 글을 완성함. 모둠 토의에서 급우의 반론을 메모하며 경청하고 핵심 논거를 알기 쉽게 "
    "정리하여 발표하는 모습이 돋보임. (목업 응답)"
)


def mock_text(body):
    action = body.get("action")
    if action == "draft":
        if body.get("versions") == 10:
            return "===버전구분===".join(f"[{i}번] {MOCK_DRAFT}" for i in range(1, 11))
        if body.get("versions") == 3:
            return "===버전구분===".join(f"[{i}번 관점] {MOCK_DRAFT}" for i in (1, 2, 3))
        return f"{MOCK_DRAFT} 메모 요약: {body.get('memo', '')[:30]}"
    if action == "spell":
        return "않됨 || 안 됨 || 부정을 나타내는 안은 띄어 씁니다. (목업)\n할수 있음 || 할 수 있음 || 의존 명사 수는 띄어 씁니다. (목업)\n없는표현 || 무시 || 원문에 없는 항목"
    if action == "polish":
        return "수업에서 환경 정책 사례를 비교하고 원리를 바탕으로 자기 견해를 설명함. 탐구 과정에서 맡은 역할을 성실히 수행하는 모습이 돋보임. (목업 교정)"
    if action == "fit":
        return body.get("text", "")[:120].rstrip() + " (목업 축약)"
    if action == "refine":
        return f"[요청 반영: {body.get('instruction', '')[:20]}] {MOCK_DRAFT}"
    return ""


class Handler(SimpleHTTPRequestHandler):
    protocol_version = "HTTP/1.0"  # 스트리밍 응답을 연결 종료로 끝낸다

    def __init__(self, *args, **kwargs):
        super().__init__(*args, directory=str(DOCS), **kwargs)

    def end_headers(self):
        self.send_header("cache-control", "no-store")
        super().end_headers()

    def do_GET(self):
        if self.path.split("?")[0] == "/api/book":
            return self._json(200, {"total": 45, "page": 1, "items": [
                {"title": "데미안", "vol": "", "author": "헤르만 헤세 지음 ; 전영애 옮김", "publisher": "민음사", "isbn": "9788937460449", "date": "20001220"},
                {"title": "세 잔의 차", "vol": "", "author": "지은이: 그레그 모텐슨, 데이비드 올리버 렐린 ; 옮긴이: 권영주", "publisher": "이레", "isbn": "9788957091494", "date": "20090101"},
                {"title": "교실 밖 국어여행", "vol": "", "author": "강혜원 외 지음", "publisher": "사계절", "isbn": "9788958284703", "date": "20100101"},
                {"title": "공중그네", "vol": "", "author": "오쿠다 히데오 저 ; 이영미 역", "publisher": "은행나무", "isbn": "9788956601021", "date": "20050101"},
                {"title": "마법천자문", "vol": "1", "author": "글: 시리얼 ; 그림: 김창환", "publisher": "아울북", "isbn": "9788950905163", "date": "20031101"},
            ]})
        if self.path.split("?")[0] == "/api/ai":
            return self._json(200, {"ok": True, "codeRequired": False})
        return super().do_GET()

    def do_POST(self):
        if self.path != "/api/ai":
            return self.send_error(404)
        length = int(self.headers.get("content-length", 0))
        body = json.loads(self.rfile.read(length) or b"{}")
        text = mock_text(body)
        if not text:
            return self._json(400, {"error": "알 수 없는 작업입니다."})

        self.send_response(200)
        self.send_header("content-type", "application/x-ndjson; charset=utf-8")
        self.end_headers()
        time.sleep(0.6)
        for i in range(0, len(text), 6):
            self._line({"t": text[i:i + 6]})
            time.sleep(0.03)
        self._line({"done": True})

    def _line(self, obj):
        self.wfile.write((json.dumps(obj, ensure_ascii=False) + "\n").encode("utf-8"))
        self.wfile.flush()

    def _json(self, status, obj):
        data = json.dumps(obj, ensure_ascii=False).encode("utf-8")
        self.send_response(status)
        self.send_header("content-type", "application/json; charset=utf-8")
        self.send_header("content-length", str(len(data)))
        self.end_headers()
        self.wfile.write(data)


if __name__ == "__main__":
    print(f"http://localhost:{PORT}  (목업 AI 응답)")
    ThreadingHTTPServer(("127.0.0.1", PORT), Handler).serve_forever()
