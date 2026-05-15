const express = require('express');
const app = express();
app.use(express.json());

const API_KEY = process.env.LAW_API_KEY || '';

const setCors = (res) => {
  res.header('Access-Control-Allow-Origin', '*');
  res.header('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
  res.header('Access-Control-Allow-Headers', 'Content-Type, Authorization, Mcp-Session-Id, Accept');
  res.header('Access-Control-Expose-Headers', 'Mcp-Session-Id');
};

app.options('*', (req, res) => { setCors(res); res.sendStatus(204); });

app.get('/', (req, res) => {
  setCors(res);
  res.json({ name: '법제처-MCP', version: '1.0.0', status: 'ok' });
});

app.post('/', async (req, res) => {
  setCors(res);
  const msgs = Array.isArray(req.body) ? req.body : [req.body];
  const results = [];
  let sessionId = req.headers['mcp-session-id'] || null;

  for (const msg of msgs) {
    const { method, params, id } = msg;

    if (method === 'initialize') {
      sessionId = Math.random().toString(36).slice(2);
      results.push({
        jsonrpc: '2.0', id,
        result: {
          protocolVersion: '2025-11-05',
          serverInfo: { name: '법제처-MCP', version: '1.0.0' },
          capabilities: { tools: {} }
        }
      });
      continue;
    }

    if (method?.startsWith('notifications/')) continue;

    if (method === 'tools/list') {
      results.push({
        jsonrpc: '2.0', id,
        result: {
          tools: [
            {
              name: 'search_law',
              description: '법제처에서 법령, 판례, 행정규칙을 검색합니다.',
              inputSchema: {
                type: 'object',
                properties: {
                  query: { type: 'string', description: '검색어 (예: 민법, 근로기준법)' },
                  target: { type: 'string', description: 'law=법령(기본), preccdnt=판례, admrul=행정규칙', default: 'law' },
                  page: { type: 'number', default: 1 }
                },
                required: ['query']
              }
            },
            {
              name: 'get_law_detail',
              description: '법령 조문 전문을 가져옵니다. search_law의 현행연혁코드 필요.',
              inputSchema: {
                type: 'object',
                properties: {
                  mst: { type: 'string', description: '현행연혁코드 (search_law 결과에서 가져옴)' },
                  law_name: { type: 'string', description: '법령명 (참고용)' }
                },
                required: ['mst']
              }
            }
          ]
        }
      });
      continue;
    }

    if (method === 'tools/call') {
      const { name, arguments: args } = params || {};
      results.push(await callTool(name, args, id));
      continue;
    }

    results.push({ jsonrpc: '2.0', id: id || null, error: { code: -32601, message: `Unknown method: ${method}` } });
  }

  if (sessionId) res.header('Mcp-Session-Id', sessionId);
  if (results.length === 0) return res.sendStatus(204);
  res.json(results.length === 1 ? results[0] : results);
});

async function callTool(name, args, id) {
  if (name === 'search_law') {
    try {
      const p = new URLSearchParams({
        target: args?.target || 'law',
        type: 'JSON',
        query: args?.query || '',
        display: '10',
        page: String(args?.page || 1)
      });
      if (API_KEY) p.set('OC', API_KEY);
      const res = await fetch(`https://www.law.go.kr/DRF/lawSearch.do?${p}`, { headers: { 'User-Agent': 'Mozilla/5.0' } });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = await res.json();
      const s = data.LawSearch;
      const raw = s?.law || [];
      const laws = Array.isArray(raw) ? raw : [raw];
      return {
        jsonrpc: '2.0', id,
        result: { content: [{ type: 'text', text: JSON.stringify({ 검색어: args?.query, 총건수: s?.totalCnt || '0', 결과: laws.map(l => ({ 법령명: l['법령명한글'], 법령구분: l['법령구분명'], 소관부처: l['소관부처명'], 공포일자: fmtDate(l['공포일자']), 현행연혁코드: l['현행연혁코드'], 원문: `https://www.law.go.kr/법령/${encodeURIComponent(l['법령명한글'] || '')}` })) }, null, 2) }] }
      };
    } catch (e) {
      return { jsonrpc: '2.0', id, result: { content: [{ type: 'text', text: `오류: ${e.message}` }], isError: true } };
    }
  }

  if (name === 'get_law_detail') {
    try {
      const p = new URLSearchParams({ target: 'law', type: 'JSON', MST: args?.mst || '' });
      if (API_KEY) p.set('OC', API_KEY);
      const res = await fetch(`https://www.law.go.kr/DRF/lawService.do?${p}`, { headers: { 'User-Agent': 'Mozilla/5.0' } });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = await res.json();
      const raw = data?.LawService?.조문?.조문단위 || [];
      const arts = Array.isArray(raw) ? raw : [raw];
      return {
        jsonrpc: '2.0', id,
        result: { content: [{ type: 'text', text: JSON.stringify({ 법령명: args?.law_name || '', 총조문수: arts.length, 조문: arts.slice(0, 30).map(a => ({ 번호: a['조문번호'], 제목: a['조문제목'] || null, 내용: a['조문내용'] })) }, null, 2) }] }
      };
    } catch (e) {
      return { jsonrpc: '2.0', id, result: { content: [{ type: 'text', text: `오류: ${e.message}` }], isError: true } };
    }
  }

  return { jsonrpc: '2.0', id, error: { code: -32601, message: `Unknown tool: ${name}` } };
}

function fmtDate(s) {
  if (!s || s.length < 8) return s || '-';
  return `${s.slice(0, 4)}.${s.slice(4, 6)}.${s.slice(6, 8)}`;
}

app.listen(3000, () => console.log('서버 실행 중'));
