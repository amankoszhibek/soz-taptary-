import { randomBytes } from 'node:crypto';

const rooms = new Map();
const token = () => randomBytes(24).toString('hex');
const lifetime = 3 * 60 * 60 * 1000;
const validText = (value, max) => typeof value === 'string' && value.trim() && value.length <= max;

export async function handleRoom(req, path, json) {
  if (req.headers['sec-fetch-site'] === 'cross-site') return json(403, {});
  const now = Date.now();
  for (const [code, room] of rooms) if (room.expires <= now) rooms.delete(code);
  let input;
  if (req.method === 'POST') {
    if (req.headers['content-type'] !== 'application/json') return json(415, {});
    let body = '';
    for await (const chunk of req.setEncoding('utf8')) {
      body += chunk;
      if (body.length > 150000) return json(413, {});
    }
    try { input = JSON.parse(body); } catch { return json(400, {}); }
    if (!input || typeof input !== 'object') return json(400, {});
  }
  const credential = req.headers.authorization?.slice(7);
  if (path === '/api/rooms' && req.method === 'POST') {
    const { title, questions } = input;
    if (!validText(title, 100) || !Array.isArray(questions) || questions.length < 1 || questions.length > 40 ||
        questions.some(q => !validText(q?.prompt, 600) || typeof q.sentence !== 'string' || q.sentence.length > 500 ||
          !Array.isArray(q.options) || q.options.length < 2 || q.options.length > 5 ||
          q.options.some(o => !validText(o, 600)) || !Number.isInteger(q.correct) ||
          q.correct < 0 || q.correct >= q.options.length || !validText(q.why, 800))) return json(400, {});
    if (rooms.size >= 60) return json(503, {});
    let code;
    do { code = randomBytes(3).toString('hex').toUpperCase(); } while (rooms.has(code));
    const host = token();
    rooms.set(code, { title, questions, host, players: new Map(), index: 0, phase: 'lobby', scene: new Map(), correct: 0, answered: 0, expires: now + lifetime });
    return json(201, { code, token: host });
  }
  const route = /^\/api\/rooms\/([A-F0-9]{6})(?:\/(join|control|answer))?$/.exec(path);
  const room = route && rooms.get(route[1]);
  if (!room) return json(404, {});
  const host = credential === room.host;
  const player = room.players.get(credential);
  const question = room.questions[room.index];
  const action = route[2];
  if (!action && req.method === 'GET') {
    const revealed = room.phase === 'reveal';
    const active = revealed || room.phase === 'question';
    return json(200, { title: room.title, phase: room.phase, index: room.index, count: room.questions.length,
      players: [...room.players.values()], votes: room.scene.size, selected: room.scene.get(credential), host, player,
      answered: room.answered, correct: room.correct,
      question: active ? { prompt: question.prompt, sentence: question.sentence, options: question.options,
        ...(revealed ? { correct: question.correct, why: question.why,
          counts: question.options.map((_, index) => [...room.scene.values()].filter(vote => vote === index).length) } : {}) } : null });
  }
  if (req.method !== 'POST') return json(405, {});
  if (action === 'join') {
    if (!validText(input.name, 30) || room.phase === 'done' || room.players.size >= 80) return json(409, {});
    const name = input.name.trim();
    if ([...room.players.values()].some(existing => existing.toLowerCase() === name.toLowerCase())) return json(409, {});
    const id = token();
    room.players.set(id, name);
    return json(201, { token: id });
  }
  if (action === 'answer') {
    if (!player) return json(403, {});
    if (room.phase !== 'question' || input.index !== room.index || room.scene.has(credential) ||
        !Number.isInteger(input.option) || input.option < 0 || input.option >= question.options.length) return json(409, {});
    room.scene.set(credential, input.option);
    return json(200, {});
  }
  if (action !== 'control' || !host) return json(403, {});
  if (input.action === 'start' && room.phase === 'lobby' && room.players.size) room.phase = 'question';
  else if (input.action === 'reveal' && room.phase === 'question') {
    room.phase = 'reveal';
    room.answered += room.scene.size;
    room.correct += [...room.scene.values()].filter(vote => vote === question.correct).length;
  } else if (input.action === 'next' && room.phase === 'reveal') {
    if (room.index + 1 < room.questions.length) {
      room.index++;
      room.scene.clear();
      room.phase = 'question';
    } else room.phase = 'done';
  } else return json(409, {});
  return json(200, {});
}
