import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { loadEnvFile } from 'node:process';
import { fileURLToPath } from 'node:url';
import { handleRoom } from './rooms.mjs';

try {
  loadEnvFile(fileURLToPath(new URL('./.env', import.meta.url)));
} catch (error) {
  if (error.code !== 'ENOENT') throw error;
}

const key = process.env.GEMINI_API_KEY?.trim();
const model = process.env.GEMINI_MODEL?.trim() || 'gemini-3.1-flash-lite';
const page = (await readFile(new URL('./index.html', import.meta.url), 'utf8'))
  .replace('id="v-ai" hidden data-online="false"', 'id="v-ai" hidden data-online="' + Boolean(key) + '"');
const assets = new Map(await Promise.all(['qrcode.js', 'crew.js'].map(async name =>
  ['/'+name, await readFile(new URL(name, import.meta.url))])));
const attempts = new Map();
let dailyWindow = 0;
let dailyCount = 0;
let inFlight = 0;

createServer(async (req, res) => {
  const path = new URL(req.url, 'http://localhost').pathname;
  res.setHeader('X-Content-Type-Options', 'nosniff');
  function json(status, data) {
    res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
    res.end(JSON.stringify(data));
  }
  if (req.method === 'GET' && (path === '/' || path === '/index.html')) {
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-cache' });
    return res.end(page);
  }
  if (req.method === 'GET' && assets.has(path)) {
    res.writeHead(200, { 'Content-Type': 'text/javascript; charset=utf-8', 'Cache-Control': 'no-cache' });
    return res.end(assets.get(path));
  }
  if (path === '/api/rooms' || path.startsWith('/api/rooms/')) {
    try { return await handleRoom(req, path, json); }
    catch { return json(400, {}); }
  }
  if (req.method !== 'POST' || path !== '/api/chat') return json(404, {});
  if (req.headers['sec-fetch-site'] === 'cross-site' || req.headers['content-type'] !== 'application/json') {
    return json(403, { error: 'Бұл сұрауға рұқсат жоқ.' });
  }
  if (!key) return json(503, { error: 'Gemini әзірге қосылмаған.' });

  try {
    let body = '';
    for await (const chunk of req.setEncoding('utf8')) {
      body += chunk;
      if (body.length > 16000) return json(413, { error: 'Сұрақ тым ұзақ.' });
    }
    let input;
    try { input = JSON.parse(body); } catch { return json(400, { error: 'Сұрақты оқу мүмкін болмады.' }); }
    const messages = input?.messages;
    if (!Array.isArray(messages) || !messages.length || messages.length > 7 || messages.at(-1)?.role !== 'user' ||
        messages.some(message => !['user', 'assistant'].includes(message?.role) ||
          typeof message.content !== 'string' || !message.content.trim() ||
          message.content.length > (message.role === 'user' ? 600 : 2000))) {
      return json(400, { error: 'Сұрақты 600 таңбадан асырмай жаз.' });
    }
    const now = Date.now();
    for (const [address, attempt] of attempts) if (attempt.until <= now) attempts.delete(address);
    if (now >= dailyWindow) {
      dailyWindow = now + 86_400_000;
      dailyCount = 0;
    }
    const address = process.env.RENDER
      ? (String(req.headers['x-forwarded-for'] || '').split(',').at(-1)?.trim() || req.socket.remoteAddress)
      : req.socket.remoteAddress;
    const attempt = attempts.get(address) || { count: 0, until: now + 60_000 };
    if (attempt.count >= 6 || dailyCount >= 150 || inFlight >= 3) {
      return json(429, { error: 'Сұрау шегіне жетті. Кейінірек қайталап көр.' });
    }
    attempt.count++;
    attempts.set(address, attempt);
    dailyCount++;
    inFlight++;
    try {
      const response = await fetch('https://generativelanguage.googleapis.com/v1beta/openai/chat/completions', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + key },
        redirect: 'error',
        signal: AbortSignal.timeout(20000),
        body: JSON.stringify({
          model, reasoning_effort: 'low', max_completion_tokens: 700,
          messages: [{
            role: 'system',
            content: 'Сен мектеп оқушысына арналған AI көмекшісің. Қазақ тілі, математика, ғылым және жалпы тақырыптар бойынша сұрақтарға қарапайым тілмен жауап бер. Әдетте қазақша жауап бер, оқушы басқа тілді сұраса, сол тілді қолдан. Сөйлемді талдау сұралса, дәл сол сөйлемді талда. Сөз табын сөйлем мүшесінен ажырат. Қажет болса қысқа мысал немесе есептің шығару жолын көрсет. Жеке деректерді сұрама. Сілтеменің мазмұнын көрдім деп айтпа. Жауапты қарапайым мәтінмен жаз.'
          }, ...messages.map(({ role, content }) => ({ role, content }))]
        })
      });
      if (response.status === 429) return json(429, { error: 'Gemini сұрау шегіне жетті. Кейінірек қайталап көр.' });
      if ([401, 403].includes(response.status)) {
        console.warn('Gemini credentials rejected', response.status);
        return json(502, { error: 'Gemini қосылымын тексеру керек. Әзірге дайын көмекті қолдана аласың.' });
      }
      if (response.ok) {
        const result = await response.json();
        const answer = result.choices?.[0]?.message?.content?.trim();
        if (answer) return json(200, { answer });
      }
      console.warn('Gemini HTTP', response.status);
    } finally {
      inFlight--;
    }
  } catch (error) {
    console.warn('Gemini request:', error.name);
  }
  return json(502, { error: 'AI көмекші қазір жауап бере алмады. Дайын көмекті қолдана аласың.' });
}).listen(Number(process.env.PORT || 3103), process.env.HOST || (process.env.RENDER ? '0.0.0.0' : '127.0.0.1'), () => {
  console.log('Сөз таптары · http://localhost:' + (process.env.PORT || 3103));
});
