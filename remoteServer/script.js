const BASE = "";

let _apiKey = localStorage.getItem("apiKey") || "";
let _authRequired = false;

function authHeaders(extra = {}) {
    if (!_authRequired) return extra;
    return { "X-API-Key": _apiKey, ...extra };
}

async function apiFetch(url, options = {}) {
    const keySnapshot = _apiKey;
    const merged = { ...options, headers: authHeaders(options.headers || {}) };
    const res = await fetch(url, merged);
    if (res.status === 401 && _authRequired) {
        // Only prompt if another concurrent 401 handler hasn't already updated the key
        if (_apiKey === keySnapshot) {
            _apiKey = prompt("API key rejected. Enter key:") || "";
            if (_apiKey) localStorage.setItem("apiKey", _apiKey);
            else localStorage.removeItem("apiKey");
        }
        return fetch(url, { ...options, headers: authHeaders(options.headers || {}) });
    }
    return res;
}

// Minecraft color code -> CSS color
const MC_COLORS = {
    "0": "#000000", "1": "#0000AA", "2": "#00AA00", "3": "#00AAAA",
    "4": "#AA0000", "5": "#AA00AA", "6": "#FFAA00", "7": "#AAAAAA",
    "8": "#555555", "9": "#5555FF", "a": "#55FF55", "b": "#55FFFF",
    "c": "#FF5555", "d": "#FF55FF", "e": "#FFFF55", "f": "#FFFFFF",
};

function escapeHtml(s) {
    return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

function parseMcText(raw) {
    // Handle mis-encoded § (Â§ from Latin-1 bleed-through)
    raw = raw.replace(/Â§/g, "§");

    const parts = raw.split("§");
    let html = escapeHtml(parts[0]);
    let color = null, bold = false, italic = false, under = false, strike = false;

    for (let i = 1; i < parts.length; i++) {
        const code = (parts[i][0] ?? "").toLowerCase();
        const text = parts[i].slice(1);

        if      (code === "r") { color = null; bold = false; italic = false; under = false; strike = false; }
        else if (MC_COLORS[code]) { color = MC_COLORS[code]; }
        else if (code === "l") { bold = true; }
        else if (code === "o") { italic = true; }
        else if (code === "n") { under = true; }
        else if (code === "m") { strike = true; }
        // §k (obfuscated) — show text as-is

        if (text) {
            const style = [];
            if (color)  style.push(`color:${color}`);
            if (bold)   style.push("font-weight:bold");
            if (italic) style.push("font-style:italic");
            const deco = [under && "underline", strike && "line-through"].filter(Boolean).join(" ");
            if (deco)   style.push(`text-decoration:${deco}`);

            html += style.length
                ? `<span style="${style.join(";")}">${escapeHtml(text)}</span>`
                : escapeHtml(text);
        }
    }
    return html;
}

// Keyboard toggle
document.getElementById("toggleKeyboardBtn").addEventListener("click", () => {
    const keys = document.getElementById("kb-keys");
    const btn = document.getElementById("toggleKeyboardBtn");
    const hiding = keys.style.display !== "none";
    keys.style.display = hiding ? "none" : "flex";
    btn.textContent = hiding ? "⌨ Show" : "⌨ Hide";
});

// Hold mode
let _holdMode = false;
const _heldKeys = new Set();

document.getElementById("holdModeBtn").addEventListener("click", () => {
    _holdMode = !_holdMode;
    const btn = document.getElementById("holdModeBtn");
    btn.classList.toggle("active", _holdMode);
    //btn.textContent = _holdMode ? "Hold ON" : "Hold";
    if (!_holdMode) {
        _heldKeys.forEach(key => {
            document.querySelector(`[data-key="${key}"]`)?.classList.remove("held");
            apiFetch(`${BASE}/presskey`, {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ key, action: "release" }),
            }).catch(() => {});
        });
        _heldKeys.clear();
    }
});

// Key press
document.getElementById("key-keyboard").addEventListener("click", async (e) => {
    const keyEl = e.target.closest(".kb-key");
    if (!keyEl) return;
    const key = keyEl.dataset.key;
    if (!key) return;

    if (_holdMode) {
        if (_heldKeys.has(key)) {
            _heldKeys.delete(key);
            keyEl.classList.remove("held");
            await apiFetch(`${BASE}/presskey`, {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ key, action: "release" }),
            }).catch(() => {});
        } else {
            _heldKeys.add(key);
            keyEl.classList.add("held");
            await apiFetch(`${BASE}/presskey`, {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ key, action: "hold" }),
            }).catch(() => {});
        }
    } else {
        keyEl.classList.add("pressed");
        setTimeout(() => keyEl.classList.remove("pressed"), 150);
        await apiFetch(`${BASE}/presskey`, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ key, action: "press" }),
        }).catch(() => {});
    }
});

// Screenshot
async function takeScreenshot(live = false) {
    const img = document.getElementById("screenshotImg");
    const url = live ? `${BASE}/screenshot?live=1` : `${BASE}/screenshot`;
    const res = await apiFetch(url);
    const blob = await res.blob();
    const prev = img.src;
    img.src = URL.createObjectURL(blob);
    img.alt = "";
    if (prev.startsWith("blob:")) URL.revokeObjectURL(prev);
}

document.getElementById("screenshotBtn").addEventListener("click", () => takeScreenshot(false));

let _autoScreenshotTimer = null;

document.getElementById("autoScreenshotBtn").addEventListener("click", () => {
    const btn = document.getElementById("autoScreenshotBtn");
    if (_autoScreenshotTimer) {
        clearInterval(_autoScreenshotTimer);
        _autoScreenshotTimer = null;
        btn.textContent = "Auto: Off";
        btn.classList.remove("active");
    } else {
        const interval = parseInt(document.getElementById("autoScreenshotInterval").value, 10);
        takeScreenshot(true);
        _autoScreenshotTimer = setInterval(() => takeScreenshot(true), interval);
        btn.textContent = "Auto: On";
        btn.classList.add("active");
    }
});

// Chat
const chatInput = document.getElementById("chatInput");
const chatSendBtn = document.getElementById("chatSendBtn");
const chatMessages = document.getElementById("chatMessages");

function appendMessage(text) {
    const li = document.createElement("li");
    li.innerHTML = parseMcText(text);
    chatMessages.appendChild(li);
    chatMessages.scrollTop = chatMessages.scrollHeight;
}

async function sendMessage() {
    const text = chatInput.value.trim();
    if (!text) return;
    chatInput.value = "";
    await apiFetch(`${BASE}/chat`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ message: text }),
    }).catch(() => {});
}

chatSendBtn.addEventListener("click", sendMessage);
chatInput.addEventListener("keydown", (e) => { if (e.key === "Enter") sendMessage(); });

const execInput = document.getElementById("execInput");
const execSendBtn = document.getElementById("execSendBtn");

async function runCommand() {
    const cmd = execInput.value.trim();
    if (!cmd) return;
    execInput.value = "";
    await apiFetch(`${BASE}/execute`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ command: cmd }),
    }).catch(() => {});
}

execSendBtn.addEventListener("click", runCommand);
execInput.addEventListener("keydown", (e) => { if (e.key === "Enter") runCommand(); });

// Job manager — running jobs
const jobList = document.getElementById("jobList");

async function refreshJobs() {
    try {
        const res = await apiFetch(`${BASE}/jobs`);
        const jobs = await res.json();
        jobList.innerHTML = "";
        if (jobs.length === 0) {
            const li = document.createElement("li");
            li.style.color = "#555";
            li.style.fontStyle = "italic";
            li.textContent = "No jobs running";
            jobList.appendChild(li);
            return;
        }
        jobs.forEach((job) => {
            const li = document.createElement("li");
            if (job.self) li.classList.add("self-job");

            const id = document.createElement("span");
            id.className = "job-id";
            id.textContent = `#${job.job_id}`;

            const cmd = document.createElement("span");
            cmd.className = "job-cmd";
            cmd.textContent = Array.isArray(job.command) ? job.command.join(" ") : job.command;
            cmd.title = cmd.textContent;

            const status = document.createElement("span");
            status.className = "job-status";
            status.textContent = job.status;

            const killBtn = document.createElement("button");
            killBtn.textContent = "Kill";
            killBtn.disabled = job.self;
            killBtn.addEventListener("click", async () => {
                await apiFetch(`${BASE}/killjob`, {
                    method: "POST",
                    headers: { "Content-Type": "application/json" },
                    body: JSON.stringify({ job_id: job.job_id }),
                }).catch(() => {});
            });

            li.append(id, cmd, status, killBtn);
            jobList.appendChild(li);
        });
    } catch (_) {}
}

// Job manager — quick launch
async function loadPredefinedJobs() {
    try {
        const res = await apiFetch(`${BASE}/predefined-jobs`);
        const jobs = await res.json();
        const container = document.getElementById("quickLaunch");
        container.innerHTML = "";
        jobs.forEach((job) => {
            const btn = document.createElement("button");
            btn.textContent = job.name;
            btn.title = job.command;
            btn.addEventListener("click", async () => {
                await apiFetch(`${BASE}/runjob`, {
                    method: "POST",
                    headers: { "Content-Type": "application/json" },
                    body: JSON.stringify({ command: job.command }),
                }).catch(() => {});
                setTimeout(refreshJobs, 500);
            });
            container.appendChild(btn);
        });
    } catch (_) {}
}

(async () => {
    try {
        const res = await fetch(`${BASE}/auth-required`);
        const { required } = await res.json();
        _authRequired = required;
    } catch (_) {}

    if (_authRequired) {
        if (!_apiKey) {
            _apiKey = prompt("Enter API key:") || "";
            if (_apiKey) localStorage.setItem("apiKey", _apiKey);
            else localStorage.removeItem("apiKey");
        }
    } else {
        localStorage.removeItem("apiKey");
        _apiKey = "";
    }

    loadPredefinedJobs();
    refreshJobs();
    setInterval(refreshJobs, 2000);
    setInterval(async () => {
        try {
            const res = await apiFetch(`${BASE}/chat/messages`);
            const msgs = await res.json();
            msgs.forEach(appendMessage);
        } catch (_) {}
    }, 1000);
})();
