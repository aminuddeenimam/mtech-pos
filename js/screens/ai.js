// ASK M-TECH AI — chat panel that answers from live POS numbers
import { icon } from '../icons.js';
import { esc, toast } from '../util.js';
import { S, post } from '../store.js';

let panel = null;
const history = [];
const SUGGEST = ['How were sales today?', 'What should I restock this week?', 'Who owes me the most?', 'Which products make the most profit?', 'Compare this week with last week', 'Which staff sold above the owner\'s price?'];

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
  const msgs = panel.querySelector('#ai-m'); const input = panel.querySelector('#ai-q');
  msgs.scrollTop = msgs.scrollHeight;
  panel.querySelector('#ai-x').onclick = () => { panel.remove(); panel = null; };
  const ask = async (q) => {
    if (!q.trim()) return;
    const sug = msgs.querySelector('.suggest'); if (sug) sug.remove();
    msgs.insertAdjacentHTML('beforeend', `<div class="msg me">${esc(q)}</div><div class="msg ai typing" id="ai-t"><span></span><span></span><span></span></div>`);
    msgs.scrollTop = msgs.scrollHeight; input.value = ''; input.disabled = true;
    try {
      const { answer } = await post('/ai/ask', { question: q, history: history.slice(-6) });
      history.push({ role: 'user', content: q }, { role: 'assistant', content: answer });
      panel.querySelector('#ai-t').outerHTML = `<div class="msg ai">${fmt(answer)}</div>`;
    } catch (e) {
      panel.querySelector('#ai-t').outerHTML = `<div class="msg ai" style="color:var(--bad)">${esc(e.message)}</div>`;
    } finally { input.disabled = false; input.focus(); msgs.scrollTop = msgs.scrollHeight; }
  };
  panel.querySelector('#ai-f').onsubmit = (e) => { e.preventDefault(); ask(input.value); };
  msgs.addEventListener('click', (e) => { const b = e.target.closest('.suggest button'); if (b) ask(b.textContent); });
  if (question) ask(question); else input.focus();
}
