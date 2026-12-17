// Cloudflare Pages Function: /api/ai
// 운영자의 Claude API 키를 서버에만 두고 정해진 작업(초안 작성·안전 다듬기·분량 맞추기·수정 요청)만 대신 호출한다.
// 브라우저가 프롬프트 전체를 보내는 방식이 아니므로 범용 프록시로 악용될 수 없다.
// 응답은 한 줄에 JSON 하나씩(NDJSON)으로 흘려보낸다: {"t":"글자"} … {"done":true} 또는 {"error":"…"}

import Anthropic from "@anthropic-ai/sdk";
import { SYSTEM_PROMPT } from "../../server/guideline.js";

const DEFAULT_MODEL = "claude-opus-5-5";
const DEFAULT_EFFORT = "low"; // 짧은 글쓰기 작업이라 low로도 충분하고 응답이 빠르다
const FALLBACK_BETA = "server-side-fallback-2026-07-01";
// 서버 측 거절 대체(fallbacks: "default")를 지원하는 모델
const FALLBACK_MODELS = new Set([
  "claude-fable-5-2", "claude-fable-5-1", "claude-opus-5-5", "claude-opus-5", "claude-sonnet-5-5",
]);

const LIMITS = { memo: 3000, text: 6000, instruction: 500, subject: 40, keyword: 30, keywords: 12 };
const AREAS = {
  seteuk: { label: "교과 세부능력 및 특기사항", maxBytes: 1500 },
  "자율·자치활동": { label: "창의적 체험활동 자율·자치활동 특기사항", maxBytes: 1500 },
  "동아리활동": { label: "창의적 체험활동 동아리활동 특기사항", maxBytes: 1500 },
  "진로활동": { label: "창의적 체험활동 진로활동 특기사항", maxBytes: 1500 },
  haengteuk: { label: "행동특성 및 종합의견", maxBytes: 900 },
  "주제선택": { label: "자유학기 주제선택 활동 특기사항", maxBytes: 3000 },
};
// 창체 활동 진행 방식(사이트의 CHANGCHE_MODES 와 같은 값) → 그 방식에 맞는 서술 예
const MODES = {
  "강연 청취": "'~에 관한 강연을 듣고'",
  "영상 시청": "'~을 다룬 영상을 시청하고'",
  "활동지 작성": "'~에 대한 대처 방안을 활동지에 정리함', '~ 실천 계획을 활동지에 작성함'",
  "토의·토론": "'모둠 토의에서 ~라는 의견을 제시함'",
  "발표": "'~을 주제로 발표함'",
  "체험·실습": "'~을 직접 해 보며'",
  "캠페인·행사 참여": "'~ 캠페인에 참여하여'",
};
const LENGTH_RATIO = { short: 0.45, normal: 0.65, full: 0.88 };

// ---------------------------------------------------------------------------
// 이용 제한 (메모리 기반, 인스턴스별 최선 노력). 같은 학교는 공인 IP가 하나일 수 있어
// IP 한도는 넉넉히, 브라우저(클라이언트 ID)별 한도는 촘촘히 둔다.
// ---------------------------------------------------------------------------
const WINDOW_MS = 60_000;
const hits = new Map();
function allow(key, max) {
  const now = Date.now();
  const list = (hits.get(key) || []).filter((t) => now - t < WINDOW_MS);
  if (list.length >= max) {
    hits.set(key, list);
    return false;
  }
  list.push(now);
  hits.set(key, list);
  if (hits.size > 5000) {
    for (const [k, v] of hits) if (!v.some((t) => now - t < WINDOW_MS)) hits.delete(k);
  }
  return true;
}

// ---------------------------------------------------------------------------
// 공통 도우미
// ---------------------------------------------------------------------------
function corsHeaders(request, env) {
  const origin = request.headers.get("origin");
  if (!origin) return {};
  const allowed = (env.ALLOWED_ORIGINS || "").split(",").map((s) => s.trim()).filter(Boolean);
  if (!allowed.includes(origin)) return {};
  return {
    "access-control-allow-origin": origin,
    "access-control-allow-headers": "content-type, x-access-code, x-client-id",
    "access-control-allow-methods": "GET, POST, OPTIONS",
    "access-control-max-age": "86400",
    vary: "origin",
  };
}

function originAllowed(request, env) {
  const origin = request.headers.get("origin");
  if (!origin) return true; // 같은 출처의 GET 등
  if (origin === new URL(request.url).origin) return true;
  return Object.keys(corsHeaders(request, env)).length > 0;
}

function json(status, body, extra = {}) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store", ...extra },
  });
}

function str(v, max) {
  if (typeof v !== "string") return "";
  const s = v.trim();
  return s.length > max ? s.slice(0, max) : s;
}

function accessCodes(env) {
  return (env.ACCESS_CODES || "").split(",").map((s) => s.trim()).filter(Boolean);
}

function checkAccess(request, env) {
  const codes = accessCodes(env);
  if (codes.length === 0) return true; // 미설정 시 공개 (운영 시 설정 권장)
  return codes.includes((request.headers.get("x-access-code") || "").trim());
}

function targetChars(maxBytes, length) {
  const ratio = LENGTH_RATIO[length] || LENGTH_RATIO.normal;
  return Math.round((maxBytes / 3) * ratio / 10) * 10; // 한글 1자 = 3바이트
}

// ---------------------------------------------------------------------------
// 작업별 사용자 프롬프트
// ---------------------------------------------------------------------------
function buildPrompt(body) {
  const action = body.action;

  if (action === "draft") {
    const area = AREAS[body.area];
    if (!area) return { error: "알 수 없는 영역입니다." };
    const memo = str(body.memo, LIMITS.memo);
    const keywords = (Array.isArray(body.keywords) ? body.keywords : [])
      .slice(0, LIMITS.keywords).map((k) => str(k, LIMITS.keyword)).filter(Boolean);
    if (!memo && keywords.length === 0) return { error: "관찰 메모나 키워드를 입력해 주세요." };
    const chars = targetChars(area.maxBytes, body.length);
    const versions = body.area === "seteuk" && Number(body.versions) === 3 ? 3
      : body.area === "주제선택" && Number(body.versions) === 10 ? 10 : 1;
    const subject = str(body.subject, LIMITS.subject);

    const lines = [];
    if (body.area === "seteuk") {
      lines.push(`중학교 '${subject || "교과"}' 과목의 ${area.label} 초안을 작성해 주세요.`);
    } else {
      lines.push(`중학교 ${area.label} 초안을 작성해 주세요.`);
    }
    if (versions === 10) {
      lines.push(
        "같은 수업을 들은 여러 학생에게 나누어 쓸 수 있도록 서로 다른 10가지 버전을 써 주세요. 버전마다 중심에 두는 활동, 문장 구조, 서술어, 참여 태도가 겹치지 않게 합니다.",
        "참여 태도는 성실함, 집중, 꼼꼼함, 끈기, 경청, 질문, 협력, 정리하는 습관처럼 수업에서 볼 수 있는 일반적인 범위에서 버전마다 다르게 쓰되 자료에 없는 개인 성과, 결과물, 수상은 지어내지 않습니다. [교사가 본 학생의 참여 모습]이나 [교사 메모]가 있으면 모든 버전이 그 내용을 담습니다.",
        `각 버전은 공백 포함 ${Math.min(chars, 230)}자 안팎의 한 문단이고 버전 사이에는 "===버전구분===" 한 줄만 넣습니다. 번호나 제목은 붙이지 않습니다.`
      );
    } else if (versions === 3) {
      lines.push(
        `서로 다른 관점으로 3가지 버전을 써 주세요. 1번은 탐구·과정 중심, 2번은 발표·협업 중심, 3번은 성장·잠재력 중심입니다.`,
        `각 버전은 공백 포함 ${chars}자 안팎의 한 문단이고 버전 사이에는 "===버전구분===" 한 줄만 넣습니다. 번호나 제목은 붙이지 않습니다.`
      );
    } else {
      lines.push(`공백 포함 ${chars}자 안팎의 한 문단으로 쓰고 어떤 경우에도 NEIS 기준 ${area.maxBytes}바이트(한글 1자 3바이트)를 넘기지 않습니다.`);
    }
    if (body.area === "자율·자치활동") {
      lines.push(
        "메모에 여러 교육·자치 활동이 담겨 있으면 나열식으로 끊지 말고 학생의 참여 태도와 역할이 드러나도록 자연스럽게 이어 주세요.",
        "메모에 '학급 회장(2026.03.01.-2026.08.09.)'처럼 임원 재임기간 괄호 표기가 있으면 글자 하나 바꾸지 말고 그대로 옮기고 그 밖의 날짜는 넣지 않습니다."
      );
    } else if (body.area === "동아리활동") {
      lines.push(
        "메모가 '(동아리명)'으로 시작하면 그 표기를 그대로 맨 앞에 둡니다.",
        "자료의 [동아리 전체가 한 활동]은 동아리 구성원 모두가 함께 한 활동입니다. 이 학생이 그 활동에 참여했다는 범위에서만 쓰고 학생 개인이 맡은 역할, 만든 작품, 거둔 성과는 [교사 메모]에 적혀 있을 때만 씁니다. 동아리 이름과 방문한 기관이나 가게 이름은 본문에 쓰지 않습니다."
      );
    }
    if (body.area === "주제선택") {
      lines.push(
        "자료의 [수업에서 반 전체가 한 활동]은 수강생 모두가 함께 한 수업 내용입니다. 학생이 그 수업에 참여했다는 범위에서만 쓰고 학생 개인의 성과나 결과물은 [교사 메모]에 있는 것만 씁니다.",
        "[수업 진행 방식]에 있는 방식에 맞는 서술어만 씁니다. 거기에 없는 발표, 토론, 탐구, 실험, 제작, 역할극은 쓰지 않습니다. 강의를 듣고 영상을 보고 활동지를 쓴 수업은 '활동지에 정리함', '자기 생각을 적음', '소감을 적음'처럼 씁니다.",
        "[주제선택 수업 이름]은 어떤 수업인지 이해하는 데만 쓰고 본문에 옮기지 않습니다. 이수시간, 강사 이름, 기관 이름도 쓰지 않습니다. 대괄호로 된 구분 제목은 본문에 옮기지 않습니다.",
        "수업 내용을 길게 설명하지 말고 학생이 수업에서 무엇을 하고 어떤 태도를 보였는지를 중심으로 씁니다."
      );
    }
    if (body.area !== "seteuk" && body.area !== "haengteuk" && body.area !== "주제선택") {
      lines.push(
        "진로 체험에서 찾아간 대학, 기관, 기업, 공연의 이름은 쓰지 않고 대학 탐방, 문화예술공연 관람, 직업 체험처럼 일반화해 씁니다. 체험에서 무엇을 느꼈거나 어떤 진로를 정했는지는 자료에 없으면 지어내지 않습니다.",
        "자료의 [학생이 참여한 활동]과 [학생이 참여한 진로 활동]은 교사가 목록에서 고른 것으로 이 학생이 실제로 참여한 활동입니다. 고르지 않은 활동은 쓰지 않습니다. 여러 개가 있으면 같은 말투로 나열하지 말고 자연스럽게 이어 씁니다.",
        "[교사가 본 학생의 참여 모습]은 교사가 관찰한 태도입니다. 이 범위 안에서만 학생의 태도를 서술하고 적혀 있지 않은 태도나 칭찬을 덧붙이지 않습니다. 대괄호로 된 구분 제목은 본문에 옮기지 않습니다."
      );
      const modes = (Array.isArray(body.modes) ? body.modes : []).filter((m) => Object.hasOwn(MODES, m));
      if (modes.length > 0) {
        lines.push(
          `이 활동은 실제로 다음 방식으로 진행되었습니다: ${modes.join(", ")}.`,
          `이 방식에 맞는 서술어만 씁니다 (${modes.map((m) => MODES[m]).join(", ")}). 메모에 따로 적혀 있지 않은 한 '탐구함', '조사함', '분석함', '실험함', '토론함', '발표함', '제작함', '역할극을 함'처럼 선택하지 않은 방식의 활동으로 바꿔 쓰지 않습니다.`,
          ...(modes.includes("활동지 작성") && !modes.includes("발표")
            ? ["학생들은 발표하지 않고 각자 활동지에 적어 정리했습니다. 문장은 '~을 활동지에 정리함', '~을 활동지에 기록함'처럼 학생이 활동지에 적은 내용(대처 방안, 예방 수칙, 실천 계획 등)으로 마무리합니다."]
            : []),
          "듣거나 본 내용 자체를 길게 옮기지 말고 그 내용에 학생이 어떻게 반응했는지(활동지에 쓴 생각, 질문, 실천 다짐을 행동으로 옮긴 모습 등 메모에 있는 것)를 중심으로 씁니다."
        );
      }
    }
    if (body.area === "seteuk" || body.area === "주제선택") {
      lines.push(
        "글 전체가 한 학생의 수업 모습을 그리는 하나의 흐름으로 읽히게 합니다. 메모와 키워드를 받은 순서대로 한 문장씩 늘어놓지 말고 가까운 내용끼리 묶어 수업에서 한 일, 그 과정에서 보인 태도, 달라진 모습 순으로 이어지게 합니다. 버전이 여러 개이면 버전마다 이렇게 씁니다.",
        "앞 문장의 내용이 다음 문장으로 이어지게 써서 문장 사이가 끊기지 않게 합니다. 관련 있는 두 내용은 '~하며', '~하고', '~하여'로 한 문장에 담을 수 있습니다. '또한', '그리고', '한편', '뿐만 아니라', '이처럼', '이를 통해' 같은 접속어나 연결 문구로 잇지 않습니다.",
        "모든 문장을 같은 틀로 시작하거나 같은 서술어로 끝내지 않고 문장 길이도 조금씩 다르게 합니다."
      );
    }
    if (body.area === "haengteuk") {
      lines.push(
        "담임교사가 한 해 동안 지켜본 모습을 종합하는 따뜻한 어조로 쓰되, 임원 재임기간 날짜는 넣지 않고 다른 영역 문구를 옮겨 적은 느낌이 나지 않게 합니다.",
        "글 전체가 한 학생을 그리는 하나의 이야기로 읽히게 합니다. 고른 특성과 메모를 받은 순서대로 한 문장씩 늘어놓지 말고 서로 가까운 내용끼리 묶어 순서를 다시 잡습니다. 예를 들어 생활 태도에서 교우 관계로, 교우 관계에서 학급에서 맡은 일로, 마지막에 성장한 모습이나 기대로 흐르게 합니다.",
        "앞 문장에서 말한 성품이 다음 문장의 행동으로 이어지게 써서 문장 사이가 끊기지 않게 합니다. 관련 있는 두 내용은 '~하며', '~하고', '~하여'로 한 문장에 담을 수 있습니다. '또한', '그리고', '한편', '뿐만 아니라', '이처럼', '이를 통해' 같은 접속어나 연결 문구로 잇지 않습니다.",
        "모든 문장을 같은 틀로 시작하거나 같은 서술어로 끝내지 않고 문장 길이도 조금씩 다르게 합니다."
      );
    }
    lines.push(
      "",
      `[선택한 키워드] ${keywords.join(", ") || "없음"}`,
      `[교사 관찰 메모]`,
      memo || "(메모 없음 — 선택한 키워드 범위 안에서만, 특정 활동을 지어내지 말고 학교생활 전반의 모습을 일반적으로 서술)"
    );
    return { prompt: lines.join("\n") };
  }

  const text = str(body.text, LIMITS.text);
  if (!text) return { error: "다듬을 문구가 비어 있습니다." };
  const maxBytes = [90, 900, 1500, 3000].includes(Number(body.maxBytes)) ? Number(body.maxBytes) : 1500;

  if (action === "spell") {
    return {
      prompt: [
        "아래 학교생활기록부 문구에서 맞춤법, 띄어쓰기, 오탈자, 조사와 어미의 문법 오류만 찾아 주세요. 맞춤법 검사기 역할입니다.",
        "맞춤법 검사기가 권하는 간결한 표현도 함께 제시합니다. 예를 들어 '자신의 생각'은 '자기 생각'으로, 겹말이나 불필요한 '의', '것', '~적'은 줄인 표현으로 고칩니다.",
        "글의 내용과 기재요령 위반은 지적하지 않습니다. '~함', '~임', '~보임' 같은 명사형 종결은 오류가 아닙니다. 확실하지 않은 것은 넣지 않습니다.",
        "오류 하나에 한 줄씩 아래 형식으로만 답합니다. 번호, 머리말, 맺음말, 따옴표는 쓰지 않습니다.",
        "틀린 표현 || 고친 표현 || 도움말",
        "틀린 표현은 원문에 있는 글자를 띄어쓰기까지 그대로 옮기고 원문에서 한 곳만 가리키도록 필요하면 앞뒤 낱말을 함께 적습니다. 고친 표현은 그 자리에 그대로 바꿔 넣을 수 있게 같은 범위로 적습니다. 도움말은 왜 틀렸는지 한 문장으로 적습니다.",
        "오류가 하나도 없으면 '오류 없음' 한 줄만 답합니다.",
        "",
        "[원문]",
        text,
      ].join("\n"),
    };
  }

  if (action === "polish") {
    const issues = (Array.isArray(body.issues) ? body.issues : []).slice(0, 30)
      .map((i) => ({ category: str(i?.category, 60), words: str(i?.words, 300), suggestion: str(i?.suggestion, 300) }))
      .filter((i) => i.words);
    return {
      prompt: [
        "아래 학교생활기록부 문구를 기재요령에 맞게 교정해 주세요.",
        "기재 금지 내용은 삭제하거나 학교 정규교육과정 안의 활동으로 일반화하고 학생이 쓴 듯한 표현·과거형·서술형 어미·추측 표현·특수문자는 교사 관찰자 시점의 현재형 명사형 문장으로 바꿉니다.",
        "문제가 없는 부분의 사실과 표현은 그대로 두고 원문에 없던 활동이나 성과를 더하지 않습니다. 임원 재임기간 괄호 표기는 물결표만 붙임표로 바꾸고 유지합니다.",
        `결과는 NEIS 기준 ${maxBytes}바이트 이내여야 합니다.`,
        ...(issues.length
          ? [
              "",
              "[자동 점검기가 찾은 표현]",
              "아래 표현은 하나도 빠짐없이 고칩니다. 고친 결과에 아래 표현이 글자 그대로 남아 있으면 안 됩니다. 수정 제안을 따르되 문장이 어색해지면 같은 뜻의 안전한 표현으로 바꾸거나 그 부분을 뺍니다.",
              "나라 이름은 아래 목록에 있는 것만 '여러 나라', '다른 나라'처럼 일반화하고 목록에 없는 나라 이름과 '중국어' 같은 언어 이름은 그대로 둡니다. '중국에 대한 관심이 많고'처럼 나라에 대한 관심을 쓴 표현은 일반화하지 않고 그 부분을 뺍니다. '이해함', '알게 됨'은 '설명함', '정리함'처럼 관찰할 수 있는 행동으로 바꿉니다. '학업 성취', 시험, 성적, 등수 표현은 빼거나 수업에서 보인 모습으로 바꿉니다. 날짜는 임원 재임기간이나 녹색생활실천도우미, 정보도우미 활동 기간이면 '2026.03.01.-2026.08.09.' 형식으로 고치고 2026학년도를 벗어난 작년 날짜는 앞에 적힌 학기에 맞추어 1학기면 '2026.03.01.-2026.08.09.', 2학기면 '2026.08.10.-2027.02.28.'로 바꾸고 그 밖의 날짜는 뺍니다.",
              ...issues.map((i) => `- ${i.category}: ${i.words} → ${i.suggestion}`),
            ]
          : []),
        "",
        "[원문]",
        text,
      ].join("\n"),
    };
  }

  if (action === "fit") {
    const chars = Math.floor((maxBytes / 3) * 0.95 / 10) * 10;
    return {
      prompt: [
        `아래 학교생활기록부 문구가 NEIS 글자 수 제한을 넘습니다. 공백 포함 ${chars}자 이내(NEIS 기준 ${maxBytes}바이트 이내)로 줄여 주세요.`,
        "학생의 구체적 행동과 개별 특성이 드러나는 부분을 우선 남기고 중복되거나 일반적인 수식어부터 덜어 냅니다. 새로운 내용을 더하지 않고 임원 재임기간 괄호 표기는 그대로 둡니다.",
        "",
        "[원문]",
        text,
      ].join("\n"),
    };
  }

  if (action === "refine") {
    const instruction = str(body.instruction, LIMITS.instruction);
    if (!instruction) return { error: "수정 요청 내용을 입력해 주세요." };
    return {
      prompt: [
        "아래 학교생활기록부 문구를 교사의 수정 요청에 맞게 고쳐 주세요.",
        "수정 요청은 문체·분량·강조점·구성을 바꾸는 데에만 따르고 기재요령에 어긋나는 내용을 넣으라는 요청이면 그 부분은 반영하지 않습니다. 요청에 새 사실이 적혀 있으면 그 사실만 반영하고 그 밖의 활동은 지어내지 않습니다.",
        `결과는 NEIS 기준 ${maxBytes}바이트 이내여야 합니다.`,
        "",
        "[수정 요청]",
        instruction,
        "",
        "[현재 문구]",
        text,
      ].join("\n"),
    };
  }

  return { error: "알 수 없는 작업입니다." };
}

// ---------------------------------------------------------------------------
// Claude 호출 (스트리밍)
// ---------------------------------------------------------------------------
function describeError(error) {
  if (error instanceof Anthropic.AuthenticationError || error instanceof Anthropic.PermissionDeniedError) {
    return { message: "서버의 Claude API 키 설정에 문제가 있습니다. 운영자에게 알려 주세요.", retryable: false };
  }
  if (error instanceof Anthropic.RateLimitError) {
    return { message: "지금 이용하는 선생님이 많습니다. 잠시 후 자동으로 다시 시도합니다.", retryable: true };
  }
  if (error instanceof Anthropic.BadRequestError) {
    return { message: "AI 요청 형식 오류입니다. 운영자에게 알려 주세요.", retryable: false };
  }
  if (error instanceof Anthropic.APIConnectionError) {
    return { message: "AI 서버 연결이 불안정합니다. 잠시 후 다시 시도합니다.", retryable: true };
  }
  if (error instanceof Anthropic.APIError) {
    const busy = error.status === 529 || error.status >= 500;
    return {
      message: busy ? "AI 서버가 혼잡합니다. 잠시 후 다시 시도합니다." : `AI 오류가 발생했습니다. (${error.status})`,
      retryable: busy,
    };
  }
  return { message: "AI 응답 중 오류가 발생했습니다.", retryable: true };
}

function openStream(client, env, prompt, signal, useFallback) {
  const model = env.MODEL || DEFAULT_MODEL;
  const params = {
    model,
    max_tokens: 8000,
    system: [{ type: "text", text: SYSTEM_PROMPT, cache_control: { type: "ephemeral" } }],
    output_config: { effort: env.EFFORT || DEFAULT_EFFORT },
    messages: [{ role: "user", content: prompt }],
  };
  if (useFallback && FALLBACK_MODELS.has(model)) {
    // 안전 분류기가 요청을 거절하면 같은 호출 안에서 대체 모델이 이어서 답한다.
    return client.beta.messages.stream({ ...params, betas: [FALLBACK_BETA], fallbacks: "default" }, { signal });
  }
  return client.messages.stream(params, { signal });
}

function streamResponse(client, env, prompt, request, headers) {
  const encoder = new TextEncoder();
  const body = new ReadableStream({
    async start(controller) {
      const send = (obj) => controller.enqueue(encoder.encode(JSON.stringify(obj) + "\n"));
      let sentText = false;

      const pump = async (useFallback) => {
        const stream = openStream(client, env, prompt, request.signal, useFallback);
        for await (const event of stream) {
          if (event.type === "content_block_delta" && event.delta.type === "text_delta") {
            sentText = true;
            send({ t: event.delta.text });
          }
        }
        return stream.finalMessage();
      };

      try {
        let final;
        try {
          final = await pump(true);
        } catch (error) {
          // 대체 모델 옵션(베타)을 계정·모델이 받지 않는 경우에 한해, 옵션 없이 한 번 더 시도한다.
          if (error instanceof Anthropic.BadRequestError && !sentText) {
            console.warn("fallbacks 옵션 없이 재시도:", error.message);
            final = await pump(false);
          } else {
            throw error;
          }
        }
        if (final.stop_reason === "refusal") {
          send({ error: "AI가 이 요청에는 답하지 않았습니다. 메모 내용을 바꿔 다시 시도해 주세요.", retryable: false });
        } else {
          send({ done: true, truncated: final.stop_reason === "max_tokens" });
        }
      } catch (error) {
        if (!request.signal.aborted) {
          console.error("Claude 호출 실패:", error?.status, error?.message);
          const info = describeError(error);
          send({ error: info.message, retryable: info.retryable });
        }
      } finally {
        controller.close();
      }
    },
  });

  return new Response(body, {
    status: 200,
    headers: {
      "content-type": "application/x-ndjson; charset=utf-8",
      "cache-control": "no-store, no-transform",
      "x-accel-buffering": "no",
      ...headers,
    },
  });
}

// ---------------------------------------------------------------------------
// 라우트
// ---------------------------------------------------------------------------
export async function onRequestOptions({ request, env }) {
  return new Response(null, { status: 204, headers: corsHeaders(request, env) });
}

// 사이트가 AI 서버 연결 여부와 접근 코드 필요 여부를 확인하는 용도
export async function onRequestGet({ request, env }) {
  return json(
    200,
    { ok: Boolean(env.ANTHROPIC_API_KEY), codeRequired: accessCodes(env).length > 0 },
    corsHeaders(request, env)
  );
}

export async function onRequestPost({ request, env }) {
  const cors = corsHeaders(request, env);
  if (!originAllowed(request, env)) return json(403, { error: "허용되지 않은 출처입니다." });
  if (!env.ANTHROPIC_API_KEY) return json(503, { error: "서버에 Claude API 키가 설정되지 않았습니다. 운영자에게 알려 주세요." }, cors);
  if (!checkAccess(request, env)) return json(401, { error: "접근 코드가 올바르지 않습니다." }, cors);

  const ip = request.headers.get("cf-connecting-ip") || "unknown";
  const clientId = str(request.headers.get("x-client-id") || "", 64) || "anon";
  const perClient = Number(env.RATE_PER_CLIENT) || 12;
  const perIp = Number(env.RATE_PER_IP) || 240;
  if (!allow(`c:${ip}:${clientId}`, perClient) || !allow(`ip:${ip}`, perIp)) {
    return json(429, { error: "요청이 너무 잦습니다. 1분쯤 뒤에 다시 시도해 주세요." }, { ...cors, "retry-after": "30" });
  }

  let body;
  try {
    const raw = await request.text();
    if (raw.length > 40_000) return json(413, { error: "입력이 너무 깁니다." }, cors);
    body = JSON.parse(raw);
  } catch {
    return json(400, { error: "요청 형식이 올바르지 않습니다." }, cors);
  }

  const { prompt, error } = buildPrompt(body || {});
  if (error) return json(400, { error }, cors);

  const client = new Anthropic({ apiKey: env.ANTHROPIC_API_KEY, maxRetries: 3 });
  return streamResponse(client, env, prompt, request, cors);
}
