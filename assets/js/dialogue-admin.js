"use strict";

const apiRoot = "https://jpreader-dialogue-admin.duki-programming.workers.dev";
const firstParty = location.origin === apiRoot;
const sessionUpdates = firstParty && typeof BroadcastChannel === "function" ? new BroadcastChannel("jpreader.session") : null;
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
let sessionId = "";
let screen = "gate";
let role = "", email = "";
const permissionsPage = () => location.pathname.replace(/\/$/, "") === "/admin/permissions";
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
  for (const name of ["gate", "waiting", "permissions", "connect", "workspace"]) byId(name).hidden = name !== view;
  const manage = permissionsPage();
  byId("page-title").textContent = manage ? "편집 권한 관리" : "대사 편집실";
  document.title = byId("page-title").textContent + " · JPReader";
  byId("signed-account").hidden = !sessionId;
  byId("signed-account").textContent = sessionId ? [email, { admin: "관리자", editor: "편집자", member: "로그인됨" }[role]].filter(Boolean).join(" · ") : "";
  byId("logout").hidden = !sessionId;
  byId("editor-nav").hidden = !manage;
  byId("access-nav").hidden = !sessionId || role !== "admin" || manage;
  byId("retry").hidden = true;
}
function message(text = "", error = false, commit = "") {
  const notice = byId("notice");
  notice.textContent = text;
  notice.classList.toggle("error", error);
  if (role === "admin" && /^[0-9a-f]{40}$/.test(commit)) {
    const link = element("a", "", "커밋 보기 ↗");
    link.href = gitRoot + "/commit/" + commit;
    link.target = "_blank"; link.rel = "noopener noreferrer";
    notice.append(link);
  }
}
async function api(path, method = "GET", body) {
  const headers = {};
  if (sessionId) {
    if (firstParty) headers["X-JPReader-Session"] = sessionId;
    else headers.Authorization = "Bearer " + sessionId;
  }
  if (body !== undefined) headers["Content-Type"] = "application/json";
  let res;
  try {
    res = await fetch(apiRoot + path, {
      method, headers, body: body === undefined ? undefined : JSON.stringify(body),
      credentials: firstParty ? "same-origin" : "omit", cache: "no-store", referrerPolicy: "no-referrer", signal: AbortSignal.timeout(30000)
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
function clearPrivate() {
  accountRun++;
  books.clear();
  for (const id of ["scene-list", "lines", "conflicts", "editor-roster"]) byId(id).replaceChildren();
  for (const id of ["scene-title", "scene-meta", "scene-count", "draft-status", "editor-count", "roster-empty"]) byId(id).textContent = "";
  byId("grant-email").value = "";
  byId("waiting-copy").textContent = byId("source-file").textContent = "";
  byId("source-file").hidden = true;
  byId("source-file").removeAttribute("href");
  clearFilters();
}
function requireLogin() {
  sessionId = ""; role = ""; email = "";
  clearPrivate(); show("gate");
  byId("login").disabled = false;
}
function useAccount(result) {
  const id = firstParty ? result.sessionId : (result.token || sessionId);
  if (!id || !result.authenticated || !["member", "editor", "admin"].includes(result.role)) throw new Error("로그인 정보를 확인하지 못했어요.");
  if (id === sessionId && role === result.role && email === result.email) return false;
  clearPrivate();
  sessionId = id; role = result.role; email = result.email;
  return true;
}
function showWaiting(title, copy, canGoBack = false) {
  show("waiting"); byId("waiting-title").textContent = title;
  byId("waiting-copy").textContent = copy; byId("back-to-edit").hidden = !canGoBack;
}
function waitForPermission() {
  if (permissionsPage() && role === "editor") {
    showWaiting("관리자만 열 수 있어요", "이 계정으로는 대사 편집실을 이용할 수 있어요.", true);
  } else {
    showWaiting("편집 권한이 필요해요", email ? "관리자에게 " + email + " 등록을 요청해 주세요. 등록이 끝나면 권한을 다시 확인할 수 있어요." : "관리자에게 등록할 이메일을 Google 계정에서 인증한 뒤 다시 로그인해 주세요.");
  }
}
function problem(err, retry = false) {
  if (err.status === 401) {
    requireLogin();
    if (err.details?.sessionChanged) { void refreshAccess(true); return; }
  }
  else if (err.status === 403 && err.details?.role) {
    role = err.details.role; clearPrivate(); waitForPermission();
  } else if (err.status === 428 && err.details?.connect && role === "admin") show("connect");
  else if (err.status === 428 && err.details?.waitingForRepository) showWaiting("저장소 연결을 기다리고 있어요", "관리자가 JPReader를 연결하면 여기서 대사를 편집할 수 있어요.");
  message(err.message, true);
  byId("retry").hidden = !retry || screen !== "workspace";
}
function openWindow() {
  const popup = window.open("about:blank", "_blank", "width=610,height=740,popup");
  if (popup) popup.opener = null;
  return popup;
}
function base64url(bytes) {
  return btoa(String.fromCharCode(...bytes)).replaceAll("+", "-").replaceAll("/", "_").replaceAll("=", "");
}
const fallbackKey = "jpreader.oauth.verifier";
let pendingLogin;
function endLogin() {
  if (pendingLogin) {
    clearTimeout(pendingLogin.timer);
    pendingLogin.channel?.close(); pendingLogin.popup?.close();
    pendingLogin = undefined;
  }
  byId("login").disabled = false; byId("cancel-login").hidden = true;
}
byId("cancel-login").addEventListener("click", () => { endLogin(); message(); });
function returnError(code) {
  return code === "cancelled" ? "로그인을 취소했어요." : "Google 계정을 확인하지 못했어요. 다시 로그인해 주세요.";
}
async function completeLogin(ticket, verifier) {
  const result = await api("/api/login/complete", "POST", { ticket, verifier });
  if (firstParty) {
    try { useAccount(await api("/api/session")); }
    catch (err) {
      if (err.status === 401) throw new Error("이 브라우저에서 편집실의 쿠키를 허용한 뒤 다시 로그인해 주세요.");
      throw err;
    }
    sessionUpdates?.postMessage("changed");
  } else { useAccount(result); }
  await openPage();
}
byId("login").addEventListener("click", async () => {
  if (pendingLogin) return;
  const popup = typeof BroadcastChannel === "function" ? openWindow() : null;
  const job = { popup };
  pendingLogin = job; byId("login").disabled = true; byId("cancel-login").hidden = false;
  message("Google에서 로그인할 계정을 선택해 주세요.");
  try {
    const verifier = base64url(crypto.getRandomValues(new Uint8Array(32)));
    const challenge = base64url(new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(verifier))));
    const mode = popup && !popup.closed ? "popup" : "tab";
    const { url: address } = await api("/api/login", "POST", { challenge, mode, page: permissionsPage() ? "permissions" : "editor" });
    if (pendingLogin !== job) return;
    const url = new URL(address);
    if (url.origin !== apiRoot || url.pathname !== "/oauth/open") throw new Error("로그인 주소를 확인할 수 없어요.");
    if (mode === "tab") {
      sessionStorage.setItem(fallbackKey, JSON.stringify({ verifier, challenge, expires: Date.now() + 12 * 60000 }));
      location.assign(url.href); return;
    }
    job.channel = new BroadcastChannel("jpreader.login." + challenge);
    job.channel.onmessage = async event => {
      const data = event.data;
      if (pendingLogin !== job || data?.kind !== "return") return;
      job.channel.postMessage({ kind: "received" });
      endLogin(); byId("login").disabled = true;
      try {
        if (data.error) throw new Error(returnError(data.error));
        await completeLogin(data.ticket, verifier);
      } catch (err) { requireLogin(); message(err.message, true); }
    };
    job.timer = setTimeout(() => { if (pendingLogin === job) { endLogin(); message("로그인 시간이 지났어요. 다시 로그인해 주세요.", true); } }, 10 * 60000);
    popup.location.href = url.href;
  } catch (err) { if (pendingLogin === job) { endLogin(); message(err.message, true); } }
});
async function receiveLogin(params) {
  history.replaceState(null, "", location.pathname);
  const challenge = params.get("challenge");
  if (!/^[\w-]{43}$/.test(challenge || "")) throw new Error("로그인을 다시 시작해 주세요.");
  const ticket = params.get("ticket"), error = params.get("error");
  if (params.get("mode") === "popup") {
    const channel = new BroadcastChannel("jpreader.login." + challenge);
    channel.onmessage = event => { if (event.data?.kind === "received") { channel.close(); window.close(); } };
    channel.postMessage({ kind: "return", ticket, error });
    message("로그인을 시작한 탭으로 돌아가 주세요."); byId("login").disabled = false;
    setTimeout(() => channel.close(), 15000);
    return;
  }
  const saved = JSON.parse(sessionStorage.getItem(fallbackKey) || "null");
  sessionStorage.removeItem(fallbackKey);
  if (error) throw new Error(returnError(error));
  if (!saved || saved.challenge !== challenge || saved.expires < Date.now()) throw new Error("로그인을 시작한 탭에서 다시 시도해 주세요.");
  await completeLogin(ticket, saved.verifier);
}
byId("logout").addEventListener("click", async () => {
  if (saving || (hasDrafts() && !confirm("저장하지 않은 문장을 지우고 로그아웃할까요?"))) return;
  try { await api("/api/logout", "POST", {}); }
  catch (err) { if (err.status !== 401 || err.details?.sessionChanged) { problem(err); return; } }
  endLogin(); requireLogin(); message("로그아웃했어요.");
  sessionUpdates?.postMessage("changed");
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
byId("retry").addEventListener("click", () => screen === "gate" ? refreshAccess(true) : loadCharacter());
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
    if (id === character && !permissionsPage()) message(item.conflicts.size ? "서로 다른 수정이 있는 문장을 확인해 주세요." : "", !!item.conflicts.size);
  } catch (err) {
    if (item.request === sequence && session === accountRun && id === character && !permissionsPage()) problem(err, true);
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
  if (scene) {
    if (role === "admin") file.href = gitRoot + "/blob/main/ios/JPReader/Resources/characters/Dialogue/" + character + ".json";
    else file.removeAttribute("href");
    file.textContent = character + ".json" + (role === "admin" ? " ↗" : "");
  }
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
  const item = book(), id = character, run = accountRun;
  if (saving || byId("save").disabled) return;
  saving = true; message(); render();
  try {
    const data = await api("/api/dialogue/" + id, "PATCH", { edits: [...item.drafts.values()] });
    if (run !== accountRun) return;
    item.drafts.clear(); install(item, data);
    message(data.commit ? names[id] + " 대사 " + data.changed + "개를 GitHub에 저장했어요. 앱에는 다음 빌드부터 반영돼요." : "수정한 문장이 이미 GitHub에 저장돼 있어요.", false, data.commit);
  } catch (err) {
    if (run !== accountRun) return;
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
let rosterRun = 0, rosterBusy = false;
function rosterLock(locked) {
  rosterBusy = locked;
  byId("grant-button").disabled = byId("grant-email").disabled = locked;
  for (const b of byId("editor-roster").querySelectorAll("button")) b.disabled = locked;
}
function renderRoster(editors) {
  const root = byId("editor-roster"); root.replaceChildren();
  byId("editor-count").textContent = editors.length + "명";
  byId("roster-empty").textContent = editors.length ? "" : "아직 등록된 편집자가 없어요.";
  for (const account of editors) {
    const row = element("li"), remove = element("button", "plain", "권한 회수");
    remove.type = "button"; remove.setAttribute("aria-label", account.email + " 편집 권한 회수");
    remove.addEventListener("click", () => {
      if (confirm(account.email + "의 편집 권한을 회수할까요?")) void loadRoster("DELETE", account.email);
    });
    row.append(element("span", "", account.email), remove); root.append(row);
  }
}
async function loadRoster(method = "GET", address) {
  if (role !== "admin" || !permissionsPage() || !sessionId) return;
  if (method !== "GET" && rosterBusy) return;
  const run = ++rosterRun, session = accountRun;
  show("permissions"); rosterLock(true); byId("retry-roster").hidden = true; message();
  if (method === "GET") byId("roster-empty").textContent = "목록을 불러오는 중이에요.";
  try {
    const result = await api("/api/editors", method, address === undefined ? undefined : { email: address });
    if (run !== rosterRun || session !== accountRun || !permissionsPage()) return;
    renderRoster(result.editors);
    if (method === "POST") { byId("grant-email").value = ""; message(address + "에 편집 권한을 부여했어요."); }
    if (method === "DELETE") message(address + "의 편집 권한을 회수했어요.");
  } catch (err) {
    if (run !== rosterRun || session !== accountRun || !permissionsPage()) return;
    if (method === "GET") byId("roster-empty").textContent = "";
    problem(err); byId("retry-roster").hidden = screen !== "permissions";
  } finally { if (run === rosterRun) rosterLock(false); }
}
byId("grant-form").addEventListener("submit", event => {
  event.preventDefault();
  if (byId("grant-form").reportValidity()) void loadRoster("POST", byId("grant-email").value.trim().toLowerCase());
});
byId("retry-roster").addEventListener("click", () => loadRoster());
async function openPage() {
  message();
  if (!sessionId) { show("gate"); return; }
  if (permissionsPage() && role === "admin") return loadRoster();
  if (permissionsPage() || role === "member") return waitForPermission();
  return loadCharacter();
}
async function refreshAccess(open = false) {
  if ((!sessionId && (!firstParty || !open)) || (sessionId && saving)) return;
  const run = accountRun;
  try {
    const result = await api("/api/session");
    if (accountRun !== run) return;
    if (useAccount(result) || open) await openPage();
  } catch (err) {
    if (accountRun !== run) return;
    if (err.status === 401) {
      const wasSignedIn = Boolean(sessionId);
      requireLogin(); message(wasSignedIn ? "로그인 기간이 끝났어요. 다시 로그인해 주세요." : "");
    } else if (open) {
      if (!sessionId) { show("gate"); byId("login").disabled = false; byId("retry").hidden = false; }
      message(err.message, true);
    }
  }
}
for (const id of ["access-nav", "editor-nav", "back-to-edit"]) byId(id).addEventListener("click", event => {
  if (event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
  event.preventDefault();
  if (saving || rosterBusy || location.pathname === event.currentTarget.pathname) return;
  history.pushState(null, "", event.currentTarget.pathname); void openPage();
});
byId("refresh-access").addEventListener("click", () => refreshAccess(true));
window.addEventListener("popstate", () => { void openPage(); });
sessionUpdates?.addEventListener("message", () => { void refreshAccess(!sessionId); });
document.addEventListener("visibilitychange", () => { if (!document.hidden) void refreshAccess(!sessionId); });
window.addEventListener("online", () => { void refreshAccess(!sessionId); });
setInterval(() => { if (!document.hidden) void refreshAccess(); }, 30000);
window.addEventListener("pageshow", event => { if (event.persisted) void refreshAccess(true); });
async function startEditor() {
  const params = new URLSearchParams(location.hash.slice(1));
  // Finish an already-started Pages OAuth return on its original browser channel.
  if (!firstParty && params.get("jpreader") !== "return") {
    const destination = new URL(permissionsPage() ? "/admin/permissions/" : "/admin/", apiRoot);
    if (new URLSearchParams(location.search).has("installation_id")) destination.search = "?installed=1";
    location.replace(destination.href);
    return;
  }
  if (params.get("jpreader") === "return") {
    requireLogin();
    byId("login").disabled = true;
    try { await receiveLogin(params); }
    catch (err) { requireLogin(); message(err.message, true); }
  } else {
    const installed = new URLSearchParams(location.search).has("installed");
    history.replaceState(null, "", location.pathname);
    byId("gate").hidden = true;
    message("로그인 상태를 확인하고 있어요.");
    await refreshAccess(true);
    if (installed && !sessionId) message("GitHub 설치를 마쳤어요. Google로 로그인하면 연결을 확인할 수 있어요.");
  }
}
void startEditor();
