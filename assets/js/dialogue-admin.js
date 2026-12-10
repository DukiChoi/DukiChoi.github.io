"use strict";

const apiRoot = "https://jpreader-dialogue-admin.duki-programming.workers.dev";
const gitRoot = "https://github.com/DukiChoi/JPReader";
const names = { tango: "탄고쨩", yuzu: "시라베" };
const kinds = { greeting: "홈 대화", map: "맵 대화", study: "단어장 한마디", location: "장소 안내", outfit: "요일별 복장" };
const tiers = ["호감도 0% 이상 ~ 30% 미만", "호감도 30% 이상 ~ 70% 미만", "호감도 70% 이상"];
const byId = id => document.getElementById(id);
const castButtons = [...document.querySelectorAll("[data-character]")];
const element = (tag, className, text) => {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
};

let character = "tango";
let token = "";
let screen = "gate";
let loginRun = 0;
let accountRun = 0;
let saving = false;
const books = new Map();
function book() {
  if (!books.has(character)) books.set(character, {
    scenes: [], fields: new Map(), drafts: new Map(), conflicts: new Map(), selected: "", request: 0, loading: false
  });
  return books.get(character);
}
function show(view) {
  screen = view;
  for (const name of ["gate", "connect", "workspace"]) byId(name).hidden = name !== view;
  byId("logout").hidden = view === "gate";
  byId("retry").hidden = true;
}
function message(text = "", error = false, commit = "") {
  const notice = byId("notice");
  notice.textContent = text;
  notice.classList.toggle("error", error);
  if (/^[0-9a-f]{40}$/.test(commit)) {
    const link = element("a", "", "커밋 보기 ↗");
    link.href = gitRoot + "/commit/" + commit;
    link.target = "_blank"; link.rel = "noopener noreferrer";
    notice.append(link);
  }
}
async function api(path, method = "GET", body) {
  const headers = {};
  if (token) headers.Authorization = "Bearer " + token;
  if (body !== undefined) headers["Content-Type"] = "application/json";
  let res;
  try {
    res = await fetch(apiRoot + path, {
      method, headers, body: body === undefined ? undefined : JSON.stringify(body),
      credentials: "omit", cache: "no-store", referrerPolicy: "no-referrer", signal: AbortSignal.timeout(30000)
    });
  } catch { throw new Error("서버에 연결하지 못했어요. 연결 상태를 확인하고 다시 시도해 주세요."); }
  const result = await res.json().catch(() => ({}));
  if (!res.ok) {
    const err = new Error(result.error || "요청을 완료하지 못했어요.");
    err.status = res.status; err.details = result;
    throw err;
  }
  return result;
}
function requireLogin() {
  token = "";
  accountRun++;
  show("gate");
  byId("login").disabled = false;
}
function problem(err, retry = false) {
  if (err.status === 401) requireLogin();
  if (err.status === 428 && err.details?.connect) show("connect");
  message(err.message, true);
  byId("retry").hidden = !retry || screen !== "workspace";
}
function openWindow() {
  const popup = window.open("about:blank", "_blank", "width=610,height=740,popup");
  if (popup) popup.opener = null;
  return popup;
}
function resetLogin() {
  byId("login").disabled = false;
  byId("auth-link").hidden = byId("cancel-login").hidden = true;
  byId("auth-link").removeAttribute("href");
}
byId("cancel-login").addEventListener("click", () => { loginRun++; resetLogin(); message(); });
byId("login").addEventListener("click", async () => {
  const run = ++loginRun;
  const popup = openWindow();
  byId("login").disabled = true;
  byId("cancel-login").hidden = false;
  message("Google 로그인 창에서 계정을 선택해 주세요.");
  try {
    const start = await api("/api/login", "POST", {});
    if (run !== loginRun) { popup?.close(); return; }
    const url = new URL(start.url);
    if (url.origin !== "https://btc-office-core.duki-programming.workers.dev") throw new Error("로그인 주소를 확인할 수 없어요.");
    if (popup && !popup.closed) popup.location.href = url.href;
    byId("auth-link").href = url.href;
    byId("auth-link").hidden = false;
    const deadline = Date.now() + 10 * 60000;
    while (Date.now() < deadline) {
      await new Promise(resolve => setTimeout(resolve, 1800));
      if (run !== loginRun) return;
      let result;
      try { result = await api("/api/login/poll", "POST", { attempt: start.attempt }); }
      catch (err) {
        if (err.status === 429 || err.status === 503 || !err.status) continue;
        throw err;
      }
      if (run !== loginRun) return;
      if (result.pending) continue;
      if (!result.authenticated || !result.token) throw new Error("다시 로그인해 주세요.");
      token = result.token;
      accountRun++;
      resetLogin();
      popup?.close();
      await loadCharacter();
      return;
    }
    throw new Error("로그인 시간이 지났어요. 다시 로그인해 주세요.");
  } catch (err) { if (run === loginRun) { popup?.close(); resetLogin(); message(err.message, true); } }
});
byId("logout").addEventListener("click", async () => {
  if (saving || (hasDrafts() && !confirm("저장하지 않은 문장을 지우고 로그아웃할까요?"))) return;
  try { await api("/api/logout", "POST", {}); }
  catch (err) { if (err.status !== 401) { problem(err); return; } }
  books.clear(); byId("scene-list").replaceChildren(); byId("lines").replaceChildren(); byId("conflicts").replaceChildren();
  byId("scene-title").textContent = byId("scene-meta").textContent = ""; clearFilters();
  byId("source-file").hidden = true;
  loginRun++; resetLogin(); requireLogin(); message("로그아웃했어요.");
});
byId("connect-button").addEventListener("click", async () => {
  const popup = openWindow();
  byId("connect-button").disabled = true;
  try {
    const setup = await api("/api/github/connect", "POST", {});
    const url = new URL(setup.install || setup.action);
    if (url.origin !== "https://github.com") throw new Error("GitHub 연결 주소를 확인할 수 없어요.");
    const host = popup && !popup.closed ? popup : window;
    if (setup.install) host.location.href = url.href;
    else {
      const form = host.document.createElement("form");
      form.method = "post"; form.action = url.href;
      const data = host.document.createElement("input");
      data.type = "hidden"; data.name = "manifest"; data.value = JSON.stringify(setup.manifest);
      form.append(data); host.document.body.append(form); form.submit();
    }
    message("GitHub에서 설치한 뒤 이곳에서 ‘연결 확인’을 눌러 주세요.");
  } catch (err) { popup?.close(); problem(err); }
  finally { byId("connect-button").disabled = false; }
});
byId("check").addEventListener("click", () => loadCharacter());
byId("retry").addEventListener("click", () => loadCharacter());
function hasDrafts() { return [...books.values()].some(item => item.drafts.size); }
window.addEventListener("beforeunload", event => {
  if (hasDrafts()) { event.preventDefault(); event.returnValue = ""; }
});

function install(item, data) {
  item.scenes = data.scenes;
  item.fields = new Map();
  for (const scene of item.scenes) for (const group of scene.groups) for (const field of group.fields) item.fields.set(field.key, field);
  item.conflicts.clear();
  for (const [key, draft] of item.drafts) {
    const current = item.fields.get(key)?.text ?? null;
    if (current === draft.after) item.drafts.delete(key);
    else if (current !== draft.before) item.conflicts.set(key, current);
  }
}
async function loadCharacter() {
  const id = character, item = book(), sequence = ++item.request, session = accountRun;
  item.loading = true;
  show("workspace"); render();
  message(names[id] + " 대사를 불러오는 중이에요.");
  try {
    const data = await api("/api/dialogue/" + id);
    if (item.request !== sequence || session !== accountRun) return;
    install(item, data);
    if (id === character) message(item.conflicts.size ? "서로 다른 수정이 있는 문장을 확인해 주세요." : "", !!item.conflicts.size);
  } catch (err) {
    if (item.request === sequence && session === accountRun && id === character) problem(err, true);
  } finally {
    if (item.request === sequence) item.loading = false;
    if (id === character && screen === "workspace" && session === accountRun) render();
  }
}
function clearFilters() {
  for (const name of ["search", "kind", "tier"]) byId(name).value = "";
}
for (const btn of castButtons) btn.addEventListener("click", () => {
  if (saving || character === btn.dataset.character) return;
  character = btn.dataset.character; clearFilters(); void loadCharacter();
});
for (const id of ["search", "kind", "tier"]) {
  byId(id).addEventListener(id === "search" ? "input" : "change", () => { byId("scene-list").scrollTop = 0; render(); });
}

function textFor(item, key) { return item.drafts.get(key)?.after ?? item.fields.get(key)?.text ?? ""; }
function title(scene) {
  const numbered = scene.order ? " " + scene.order : "";
  if (scene.kind === "map") return scene.place + " · 대화" + numbered;
  if (scene.kind === "location") return scene.place;
  return kinds[scene.kind] + numbered;
}
function sceneInfo(scene) { return [scene.place, tiers[scene.tier]].filter(Boolean).join(" · "); }
function shown(item) {
  const kind = byId("kind").value, tier = byId("tier").value, query = byId("search").value.trim().toLocaleLowerCase();
  return item.scenes.filter(scene => {
    if ((kind && scene.kind !== kind) || (tier !== "" && scene.tier !== Number(tier))) return false;
    if (!query || [title(scene), sceneInfo(scene), kinds[scene.kind]].join(" ").toLocaleLowerCase().includes(query)) return true;
    return scene.groups.some(group => group.fields.some(f => textFor(item, f.key).toLocaleLowerCase().includes(query)));
  });
}
function dirtyScene(item, scene) { return scene.groups.some(g => g.fields.some(f => item.drafts.has(f.key))); }
function renderList(item, scenes) {
  const list = byId("scene-list"), fragment = document.createDocumentFragment();
  byId("scene-count").textContent = item.loading && !item.scenes.length ? "" : scenes.length + "개";
  if (!scenes.length) fragment.append(element("p", "empty", item.loading ? "불러오는 중…" : "조건에 맞는 장면이 없어요."));
  for (const scene of scenes) {
    const button = element("button", "scene-item");
    button.type = "button"; button.dataset.scene = scene.id;
    button.setAttribute("aria-current", String(scene.id === item.selected));
    button.classList.toggle("dirty", dirtyScene(item, scene));
    const label = [title(scene), scene.tier === null ? "" : ["초반", "중반", "후반"][scene.tier]].filter(Boolean).join(" · ");
    button.append(element("strong", "", label), element("span", "", textFor(item, scene.preview)));
    button.addEventListener("click", () => {
      item.selected = scene.id;
      for (const other of list.children) other.setAttribute("aria-current", String(other === button));
      renderDetails(item, scene);
    });
    fragment.append(button);
  }
  list.replaceChildren(fragment);
}
function resize(input) { input.style.height = "auto"; input.style.height = (input.scrollHeight + 2) + "px"; }
function fitLines() { byId("lines").querySelectorAll("textarea").forEach(resize); }
let lastWidth = 0;
new ResizeObserver(entries => {
  const width = entries[0].contentRect.width;
  if (width > 0 && Math.abs(width - lastWidth) > 1) { lastWidth = width; fitLines(); }
}).observe(byId("lines"));
document.fonts?.ready.then(fitLines);
function refreshControls(item) {
  const n = item.drafts.size, invalid = [...item.drafts.values()].some(draft => !draft.after.trim());
  byId("draft-status").textContent = saving ? "저장 중…" : n ? "수정한 문장 " + n + "개" : "저장된 원본";
  if (item.loading || !item.scenes.length) byId("draft-status").textContent = "";
  byId("draft-status").classList.toggle("changed", !!n);
  byId("save").disabled = saving || item.loading || !n || invalid || !!item.conflicts.size;
  byId("logout").disabled = saving;
  for (const btn of castButtons) {
    const id = btn.dataset.character;
    btn.disabled = saving; btn.setAttribute("aria-pressed", String(id === character));
    const count = books.get(id)?.drafts.size || 0;
    btn.classList.toggle("pending", !!count);
    btn.title = count ? names[id] + " · 저장할 문장 " + count + "개" : names[id];
  }
}
function lineInput(item, scene, field) {
  const label = element("label", "line " + field.role), name = element("span", "", field.label);
  const input = element("textarea");
  input.rows = 1; input.maxLength = 8000; input.dataset.field = field.key;
  input.value = textFor(item, field.key); input.spellcheck = false; input.disabled = saving || item.loading;
  input.setAttribute("aria-invalid", String(!input.value.trim()));
  label.classList.toggle("dirty", item.drafts.has(field.key)); label.append(name, input);
  input.addEventListener("input", () => {
    const existing = item.drafts.get(field.key);
    const before = existing?.before ?? field.text;
    if (input.value === field.text) { item.drafts.delete(field.key); item.conflicts.delete(field.key); }
    else item.drafts.set(field.key, { key: field.key, before, after: input.value });
    label.classList.toggle("dirty", item.drafts.has(field.key));
    input.setAttribute("aria-invalid", String(!input.value.trim()));
    resize(input); refreshControls(item);
    const selected = byId("scene-list").querySelector("[aria-current=true]");
    if (selected) {
      selected.classList.toggle("dirty", dirtyScene(item, scene));
      if (field.key === scene.preview) selected.lastChild.textContent = input.value;
    }
    if (existing || item.conflicts.size) renderConflicts(item);
  });
  return label;
}
function renderConflicts(item) {
  const container = byId("conflicts");
  container.replaceChildren();
  for (const [key, current] of item.conflicts) {
    const draft = item.drafts.get(key);
    if (!draft) continue;
    const panel = element("section", "conflict"), actions = element("div", "actions");
    panel.append(element("h3", "", "함께 수정된 문장"), element("p", "", "내 수정 · " + draft.after),
      element("p", "", current === null ? "GitHub에서 이 문장을 삭제했어요." : "GitHub 원문 · " + current));
    function resolve(label, keep) {
      const button = element("button", "secondary", label); button.type = "button";
      button.addEventListener("click", () => {
        if (keep) draft.before = current; else item.drafts.delete(key);
        item.conflicts.delete(key); render();
      });
      actions.append(button);
    }
    resolve(current === null ? "내 수정 지우기" : "GitHub 원문 쓰기", false);
    if (current !== null) resolve("내 문장 유지", true);
    panel.append(actions); container.append(panel);
  }
}
function renderDetails(item, scene) {
  byId("scene-meta").textContent = scene ? [names[character], kinds[scene.kind], sceneInfo(scene)].filter(Boolean).join("  /  ") : "";
  byId("scene-title").textContent = scene ? title(scene) : item.loading ? "대사를 불러오는 중…" : "장면을 선택해 주세요";
  const file = byId("source-file"); file.hidden = !scene;
  if (scene) { file.href = gitRoot + "/blob/main/ios/JPReader/Resources/characters/Dialogue/" + character + ".json"; file.textContent = character + ".json ↗"; }
  renderConflicts(item);
  const fragment = document.createDocumentFragment();
  if (scene) for (const group of scene.groups) {
    const section = element("section", "group"), header = element("div", "group-head");
    header.append(element("h3", "", group.title));
    if (group.note) header.append(element("small", "", group.note));
    section.append(header);
    for (const field of group.fields) section.append(lineInput(item, scene, field));
    fragment.append(section);
  }
  byId("lines").replaceChildren(fragment); fitLines();
}
function render() {
  const item = book(), scenes = shown(item);
  const scene = scenes.find(s => s.id === item.selected) ?? scenes[0];
  item.selected = scene?.id ?? "";
  renderList(item, scenes); renderDetails(item, scene); refreshControls(item);
}
async function save() {
  const item = book(), id = character;
  if (saving || byId("save").disabled) return;
  saving = true; message(); render();
  try {
    const data = await api("/api/dialogue/" + id, "PATCH", { edits: [...item.drafts.values()] });
    item.drafts.clear(); install(item, data);
    message(data.commit ? names[id] + " 대사 " + data.changed + "개를 GitHub에 저장했어요. 앱에는 다음 빌드부터 반영돼요." : "수정한 문장이 이미 GitHub에 저장돼 있어요.", false, data.commit);
  } catch (err) {
    if (err.status === 409 && Array.isArray(err.details?.conflicts)) {
      for (const conflict of err.details.conflicts) {
        item.conflicts.set(conflict.key, conflict.current);
        const field = item.fields.get(conflict.key);
        if (field && conflict.current !== null) field.text = conflict.current;
      }
      // Refresh field values as well as the conflict. Preserve the writer's drafts.
      try { install(item, await api("/api/dialogue/" + id)); }
      catch (reload) { problem(reload, true); return; }
    }
    problem(err);
  } finally { saving = false; byId("logout").disabled = false; if (screen === "workspace") render(); }
}
byId("save").addEventListener("click", save);
document.addEventListener("keydown", event => {
  if (!event.isComposing && (event.ctrlKey || event.metaKey) && event.key === "Enter" && screen === "workspace") {
    event.preventDefault(); void save();
  }
});
async function startEditor() {
  if (!token) {
    requireLogin();
    if (new URLSearchParams(location.search).has("installation_id")) {
      history.replaceState(null, "", location.pathname);
      message("GitHub 설치를 마쳤어요. 원래 편집 탭에서 ‘연결 확인’을 누르거나, 이 탭에서 Google로 로그인하세요.");
    }
    return;
  }
  try {
    await api("/api/session");
    await loadCharacter();
  } catch (err) {
    requireLogin();
    if (err.status !== 401) message(err.message, true);
  }
}
void startEditor();
window.addEventListener("pageshow", event => {
  if (event.persisted && token) void startEditor();
});
