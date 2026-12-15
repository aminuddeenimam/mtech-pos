// ASK M-TECH AI — chat panel that answers from live POS numbers
import { icon } from '../icons.js';
import { esc, toast } from '../util.js';
import { S, post } from '../store.js';
import { API_BASE, getToken } from '../api.js';

let panel = null;
const history = [];
const SUGGEST = ['How were sales today?', 'What should I restock this week?', 'Who owes me the most?', 'Which products make the most profit?', 'Compare this week with last week', 'Which staff sold above the owner\'s price?'];

// Ask the server and show the answer word by word as the AI writes it.
// onText gets the whole answer so far. Falls back to the one-piece answer if streaming is not possible.
async function askStream(body, onText, onStatus) {
  const ctrl = new AbortController();
  let timer = setTimeout(() => ctrl.abort(), 90000); // a sleeping free server can take ~50s to wake
  let res;
  try {
    res = await fetch(API_BASE + '/ai/ask-stream', { method: 'POST', signal: ctrl.signal,
      headers: { 'Content-Type': 'application/json', ...(getToken() ? { Authorization: 'Bearer ' + getToken() } : {}) }, body: JSON.stringify(body) });
  } catch (e) {
    clearTimeout(timer);
    throw new Error(navigator.onLine ? 'Could not reach the server. Check your internet and try again.' : 'The AI needs internet. You are offline.');
  }
  if (res.status === 404 || !res.body) { clearTimeout(timer); const { answer } = await post('/ai/ask', body); onText(answer); return answer; } // older server
  if (!res.ok) {
    clearTimeout(timer);
    let msg = `Request failed (${res.status})`; try { msg = (await res.json()).error || msg; } catch { /* empty */ }
    if (res.status === 401) window.dispatchEvent(new Event('mtech:logout'));
    throw new Error(msg);
  }
  const reader = res.body.getReader(); const dec = new TextDecoder(); let buf = ''; let all = '';
  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      clearTimeout(timer); timer = setTimeout(() => ctrl.abort(), 60000); // still writing: keep going
      buf += dec.decode(value, { stream: true });
      let i;
      while ((i = buf.indexOf('\n')) >= 0) {
        const line = buf.slice(0, i).trim(); buf = buf.slice(i + 1);
        if (!line) continue;
        let o; try { o = JSON.parse(line); } catch { continue; }
        if (o.error) throw new Error(o.error);
        if (o.status && onStatus) onStatus(o.status);
        if (typeof o.t === 'string') { all += o.t; onText(all); }
      }
    }
  } catch (e) {
    if (e.name === 'AbortError') throw new Error('The AI took too long. Try again.');
    throw e;
  } finally { clearTimeout(timer); }
  if (!all.trim()) throw new Error('The AI could not answer that. Try asking in a different way.');
  return all.trim();
}

function fmt(text) { // light markdown: **bold** and bullet lines
  return esc(text).replace(/\*\*(.+?)\*\*/g, '<b>$1</b>').replace(/^[-•] /gm, '• ');
}

export function openAI(question) {
  if (!S.aiEnabled) { toast('AI is not switched on yet. The owner adds an AI key on the server.', 'bad'); return; }
  if (panel) { panel.remove(); panel = null; if (!question) return; }
  panel = document.createElement('div');
  panel.className = 'card ai-panel';
  panel.innerHTML = `<div class="row" style="padding:14px 16px;border-bottom:1px solid var(--line)">
      <div class="avatar gold">${icon('sparkles').replace('<svg', '<svg style="width:20px;height:20px"')}</div>
      <div class="grow"><b>M-Tech AI</b><div class="tiny muted">Answers from your live sales, stock & debts</div></div>
      <button class="icon-btn" id="ai-x">${icon('x')}</button></div>
    <div class="ai-msgs" id="ai-m">
      ${history.length ? history.map((h) => `<div class="msg ${h.role === 'user' ? 'me' : 'ai'}">${h.role === 'user' ? esc(h.content) : fmt(h.content)}</div>`).join('')
        : `<div class="msg ai">Hello ${esc(S.user.name.split(' ')[0])}! Ask me anything about your shop — in English, Hausa or Pidgin.</div><div class="suggest">${SUGGEST.map((s) => `<button>${esc(s)}</button>`).join('')}</div>`}
    </div>
    <form class="row" id="ai-f" style="padding:12px;border-top:1px solid var(--line)"><input class="input grow" id="ai-q" placeholder="Ask a question…" autocomplete="off"><button class="btn gold" type="submit">${icon('send')}</button></form>`;
  document.body.appendChild(panel);
  if (S.online !== false) fetch(API_BASE + '/health').catch(() => {}); // wake the server early
  const msgs = panel.querySelector('#ai-m'); const input = panel.querySelector('#ai-q');
  msgs.scrollTop = msgs.scrollHeight;
  panel.querySelector('#ai-x').onclick = () => { panel.remove(); panel = null; };
  const ask = async (q) => {
    if (!q.trim()) return;
    const sug = msgs.querySelector('.suggest'); if (sug) sug.remove();
    msgs.insertAdjacentHTML('beforeend', `<div class="msg me">${esc(q)}</div><div class="msg ai typing" id="ai-t"><span></span><span></span><span></span></div>`);
    msgs.scrollTop = msgs.scrollHeight; input.value = ''; input.disabled = true;
    const box = panel.querySelector('#ai-t'); box.removeAttribute('id');
    const near = () => msgs.scrollHeight - msgs.scrollTop - msgs.clientHeight < 80;
    try {
      const answer = await askStream({ question: q, history: history.slice(-6) },
        (sofar) => { const stick = near(); box.classList.remove('typing'); box.innerHTML = fmt(sofar); if (stick) msgs.scrollTop = msgs.scrollHeight; },
        (st) => { if (st === 'thinking' && box.classList.contains('typing')) box.title = 'Thinking…'; });
      history.push({ role: 'user', content: q }, { role: 'assistant', content: answer });
      box.classList.remove('typing'); box.innerHTML = fmt(answer);
    } catch (e) {
      box.classList.remove('typing'); box.style.color = 'var(--bad)'; box.textContent = e.message;
    } finally { input.disabled = false; input.focus(); msgs.scrollTop = msgs.scrollHeight; }
  };
  panel.querySelector('#ai-f').onsubmit = (e) => { e.preventDefault(); ask(input.value); };
  msgs.addEventListener('click', (e) => { const b = e.target.closest('.suggest button'); if (b) ask(b.textContent); });
  if (question) ask(question); else input.focus();
}
