const $ = (s) => document.querySelector(s);
const form = $("#form");
const results = $("#results");

const esc = (s) => String(s ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);

function copyBtn(text, label = "Copy") {
  const id = "c" + Math.random().toString(36).slice(2);
  queueMicrotask(() => {
    const b = document.getElementById(id);
    if (b) b.onclick = () => navigator.clipboard.writeText(text).then(() => { b.textContent = "Copied!"; setTimeout(() => (b.textContent = label), 1200); });
  });
  return `<button type="button" class="copy" id="${id}">${label}</button>`;
}

async function loadStatus() {
  try {
    const s = await (await fetch("/api/status")).json();
    $("#status").innerHTML = [
      `<span class="ok">Claude: ${s.claudeBackend === "api" ? "API key" : "Claude Code login (no API billing)"}</span>`,
      `<span class="${s.youtubeApi ? "ok" : "warn"}">YouTube API ${s.youtubeApi ? "✓" : "✗ (using suggestions + web search)"}</span>`,
      `<span class="${s.pinterest ? "ok" : "warn"}">Pinterest ${s.pinterest ? "✓" : "✗"}</span>`,
      `<span>Library: ${s.libraries.map((l) => `${l.game} (${l.count})`).join(", ") || "empty"}</span>`,
    ].join("");
    $("#libs").innerHTML = s.libraries.map((l) => `<option value="${esc(l.game.replace(/-/g, " "))}">`).join("");
  } catch { /* server not ready */ }
}

function busy(msg) {
  results.innerHTML = `<div class="loading"><div class="spinner"></div>${esc(msg)}</div>`;
}

function renderTrends(t) {
  if (!t) return "";
  const vids = (t.top || t.videos || []).slice(0, 8);
  const sugg = t.suggestions || t.searchSuggestions || [];
  return `<div class="block"><h3>📈 Trending now</h3>
    ${vids.length ? `<ol class="trend">${vids.map((v) => `<li><a href="${v.url}" target="_blank" rel="noopener">${esc(v.title)}</a> <span>${v.views.toLocaleString()} views · ${v.viewsPerHour.toLocaleString()}/h</span></li>`).join("")}</ol>` : ""}
    ${sugg.length ? `<p><b>What people search:</b></p><p class="chips">${sugg.map((s) => `<span>${esc(s)}</span>`).join("")}</p>` : ""}
    ${t.topTags?.length ? `<p><b>Top tags:</b> ${esc(t.topTags.map((x) => x.tag).join(", "))}</p>` : ""}
  </div>`;
}

function renderResult(r) {
  const m = r.metadata;
  const ending = r.ending
    ? `<div class="block"><h3>⏮ Previous video ending</h3><p>${esc(r.ending.whatHappened)}</p><p><b>Cliffhanger:</b> ${esc(r.ending.cliffhanger)}</p></div>`
    : "";
  results.innerHTML = `
    ${r.warnings?.length ? `<div class="warnbox">${r.warnings.map(esc).join("<br>")}</div>` : ""}
    <div class="block"><h3>🖼 Thumbnails <small>(click to download)</small></h3>
      <div class="thumbs">${r.thumbnails.map((u, i) => `<a href="${u}" download="thumbnail-${i + 1}.jpg"><img src="${u}" alt="Thumbnail ${i + 1}" /></a>`).join("") || "<p>No thumbnail generated.</p>"}</div>
      <div class="row"><input id="rerollText" placeholder="New text (use | for several)" value="${esc(m.thumbnailTexts.join(" | "))}" />
      <button type="button" id="reroll" class="secondary">🎲 New thumbnails</button></div>
    </div>
    ${ending}
    <div class="block"><h3>🏷 Titles</h3>
      ${m.titles.map((t) => `<div class="title"><div><b>${esc(t.title)}</b> <span class="len">${t.title.length} chars</span><br><small>${esc(t.angle)}</small></div>${copyBtn(t.title)}</div>`).join("")}
    </div>
    <div class="block"><h3>📝 Description ${copyBtn(m.description)}</h3><pre>${esc(m.description)}</pre></div>
    <div class="block"><h3># Hashtags ${copyBtn(m.hashtags.join(" "))}</h3><p class="chips">${m.hashtags.map((h) => `<span>${esc(h)}</span>`).join("")}</p></div>
    <div class="block"><h3>🔖 Tags <small>(${m.tags.join(",").length}/500)</small> ${copyBtn(m.tags.join(", "))}</h3><p class="chips">${m.tags.map((h) => `<span>${esc(h)}</span>`).join("")}</p></div>
    <div class="block"><h3>📌 Pinned comment ${copyBtn(m.pinnedComment)}</h3><p>${esc(m.pinnedComment)}</p></div>
    <div class="block"><h3>💡 SEO notes</h3><ul>${m.seoNotes.map((n) => `<li>${esc(n)}</li>`).join("")}</ul>
      <p><a href="${r.textFile}" download>⬇ Download everything as .txt</a></p></div>
    ${renderTrends(r.trend)}
    ${r.webTrends ? `<div class="block"><h3>🌐 Web trend research</h3><pre>${esc(r.webTrends)}</pre></div>` : ""}
  `;

  $("#reroll").onclick = async () => {
    const fd = new FormData(form);
    fd.set("game", r.game);
    fd.set("texts", $("#rerollText").value);
    fd.set("badge", fd.get("badge") || r.badge || "");
    fd.set("addLogo", form.addLogo.checked ? "true" : "false");
    $("#reroll").textContent = "Rendering…";
    const res = await fetch("/api/thumbnail", { method: "POST", body: fd });
    const data = await res.json();
    if (!res.ok) { $("#reroll").textContent = "🎲 New thumbnails"; return alert(data.error); }
    r.thumbnails = data.thumbnails;
    renderResult(r);
  };
}

form.onsubmit = async (e) => {
  e.preventDefault();
  const fd = new FormData(form);
  fd.set("addLogo", form.addLogo.checked ? "true" : "false");
  fd.set("useTrends", form.useTrends.checked ? "true" : "false");
  if (!fd.get("game") && !fd.get("previousVideo")) return alert("Enter a game name or a previous video.");
  $("#go").disabled = true;
  busy(fd.get("previousVideo")
    ? "Checking how your last video ended, researching trends, writing metadata… (1-3 min)"
    : "Researching trends and writing metadata… (~1 min)");
  try {
    const res = await fetch("/api/generate", { method: "POST", body: fd });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error);
    renderResult(data);
    loadStatus();
  } catch (err) {
    results.innerHTML = `<div class="warnbox">❌ ${esc(err.message)}</div>`;
  } finally {
    $("#go").disabled = false;
  }
};

$("#trendBtn").onclick = async () => {
  const game = form.game.value.trim();
  if (!game) return alert("Enter a game name.");
  busy("Checking what's trending…");
  try {
    const res = await fetch(`/api/trending?game=${encodeURIComponent(game)}`);
    const t = await res.json();
    if (!res.ok) throw new Error(t.error);
    results.innerHTML = (t.warning ? `<div class="warnbox">${esc(t.warning)}</div>` : "") + renderTrends(t) + (t.webTrends ? `<div class="block"><h3>🌐 Web trend research</h3><pre>${esc(t.webTrends)}</pre></div>` : "");
  } catch (err) {
    results.innerHTML = `<div class="warnbox">❌ ${esc(err.message)}</div>`;
  }
};

$("#pinBtn").onclick = async () => {
  $("#pinMsg").textContent = "Importing…";
  const res = await fetch("/api/pinterest/import", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ board: $("#pinBoard").value, game: $("#pinGame").value }),
  });
  const d = await res.json();
  $("#pinMsg").textContent = res.ok ? `Added ${d.added} images (${d.skipped} skipped).` : `❌ ${d.error}`;
  loadStatus();
};

loadStatus();
