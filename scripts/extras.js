/* =====================================================================
   ShurikenDex extras
   1) Battle speed button (1x / 2x)
   2) Multi-Pokemon training (train up to 6 Pokemon in one session)
   3) Admin panel (hidden behind a local passcode convenience lock)

   Loaded last (see index.html). The game loop reads saved.gameSpeed,
   and explore.js calls trainingParty() / applyTrainingEffects().
   ===================================================================== */

// ---------- config ----------
const ADMIN_PASSCODE = "michealjackson<3"; // Client-side only; not secure for online/admin data
const MAX_GAME_SPEED = 20;

// ---------- styles ----------
(function injectExtraStyles() {
    const css = `
    /* speed button (sits above the Leave Combat button) */
    #speed-toggle{
        height:auto; font-size:1rem; width:95%; border-radius:0.3rem;
        background:rgb(120,96,190); color:white; display:flex;
        justify-content:center; align-items:center; gap:0.5rem;
        padding:0.5rem; box-shadow:rgba(0,0,0,0.2) 2px 2px 3px;
        margin-bottom:0.5rem; cursor:pointer; transition:0.1s;
        flex-shrink:0; user-select:none; -webkit-user-select:none;
    }
    #speed-toggle.fast{ background:rgb(214,120,40); outline:2px solid rgb(255,200,120); }
    #speed-toggle:hover{ scale:1.02; }
    #speed-toggle:active{ scale:0.95; }
    #speed-toggle svg{ height:1.4rem; width:1.4rem; flex-shrink:0; }

    /* training party strip */
    #training-party{
        width:100%; margin-top:0.5rem; display:flex; flex-direction:column;
        align-items:center; gap:0.35rem; color:var(--light2);
    }
    #training-party .tp-title{
        font-size:0.9rem; background:rgba(0,0,0,0.55);
        padding:0.1rem 0.6rem; border-radius:0.3rem;
    }
    #training-party .tp-row{
        display:flex; gap:0.4rem; flex-wrap:wrap; justify-content:center;
    }
    #training-party .tp-chip{
        position:relative; width:3.6rem; height:3.6rem; background:var(--dark2);
        border:2px solid var(--light1); border-radius:0.4rem; display:flex;
        justify-content:center; align-items:center; cursor:pointer; transition:0.1s;
        margin-bottom:0;
    }
    #training-party .tp-chip img{
        max-width:100%; max-height:100%; object-fit:contain; image-rendering:pixelated;
    }
    #training-party .tp-slot{ display:flex; flex-direction:column; align-items:center; width:4.6rem; }
    #training-party .tp-assign{
        font-size:0.65rem; text-align:center; line-height:1.1; margin-top:0.05rem;
        background:rgba(0,0,0,0.55); padding:0.05rem 0.25rem; border-radius:0.2rem;
    }
    #training-party .tp-assign.set{ color:var(--accent); }
    #tp-chooser{
        position:fixed; inset:0; background:rgba(0,0,0,0.7); z-index:100001;
        display:flex; justify-content:center; align-items:center; padding:1rem; box-sizing:border-box;
    }
    #tp-chooser .tp-box{
        width:100%; max-width:24rem; max-height:90%; overflow:auto; background:var(--dark1);
        color:var(--light2); border:2px solid var(--accent); border-radius:0.6rem;
        padding:0.7rem; display:flex; flex-direction:column; gap:0.4rem;
    }
    #tp-chooser .tp-opt{
        background:var(--dark2); border-radius:0.3rem; padding:0.45rem 0.6rem; cursor:pointer;
        border-left:4px solid var(--light1); display:flex; justify-content:space-between; gap:0.5rem;
    }
    #tp-chooser .tp-opt.sel{ outline:2px solid var(--accent); }
    #tp-chooser .tp-opt.off{ opacity:0.4; cursor:not-allowed; }
    #tp-chooser .tp-opt.danger{ background:rgb(219,91,74); color:white; }
    #training-party .tp-chip.lead{ border-color:var(--accent); }
    #training-party .tp-chip.add{
        border-style:dashed; font-size:1.8rem; color:var(--light1);
    }
    #training-party .tp-chip:hover{ scale:1.05; }
    #training-party .tp-chip:active{ scale:0.95; }
    #training-party .tp-badge{
        position:absolute; bottom:-0.4rem; left:50%; transform:translateX(-50%);
        font-size:0.65rem; background:var(--dark1); color:var(--light2);
        padding:0 0.3rem; border-radius:0.2rem; white-space:nowrap;
        border:1px solid var(--light1);
    }
    #training-party .tp-hint{
        font-size:0.75rem; background:rgba(0,0,0,0.55); padding:0.15rem 0.6rem;
        border-radius:0.3rem; text-align:center; max-width:92%;
    }


    /* toasts */
    #xtoast-wrap{
        position:fixed; top:0.6rem; left:50%; transform:translateX(-50%); z-index:99999;
        display:flex; flex-direction:column; gap:0.4rem; align-items:center;
        pointer-events:none; width:92%; max-width:26rem;
    }
    .xtoast{
        background:var(--dark1); color:var(--light2); border:2px solid var(--accent);
        border-radius:0.5rem; padding:0.45rem 0.8rem; text-align:center; font-size:1rem;
        box-shadow:0 6px 18px rgba(0,0,0,0.5); animation:xtoastIn 0.25s ease-out;
        transition:opacity 0.4s, transform 0.4s;
    }
    .xtoast.out{ opacity:0; transform:translateY(-0.6rem); }
    @keyframes xtoastIn{ from{ opacity:0; transform:translateY(-0.8rem) } to{ opacity:1; transform:none } }

    /* kill streak badge */
    #streak-badge{
        height:auto; font-size:1rem; width:95%; border-radius:0.3rem; background:rgb(60,140,95);
        color:white; display:none; justify-content:center; align-items:center; padding:0.4rem;
        box-shadow:rgba(0,0,0,0.2) 2px 2px 3px; margin-bottom:0.5rem; flex-shrink:0;
    }

    /* goals panel */
    #goals-overlay{
        position:fixed; inset:0; background:rgba(0,0,0,0.75); z-index:100000;
        display:none; justify-content:center; align-items:flex-start; overflow:auto;
        padding:1rem; box-sizing:border-box;
    }
    #goals-panel{
        width:100%; max-width:34rem; background:var(--dark1); color:var(--light2);
        border:2px solid var(--accent); border-radius:0.6rem; padding:0.8rem;
        display:flex; flex-direction:column; gap:0.6rem; box-sizing:border-box;
    }
    #goals-panel .g-head{ display:flex; justify-content:space-between; align-items:center; font-size:1.4rem; color:var(--accent); }
    #goals-panel .g-btn{ background:var(--light1); color:var(--dark1); border-radius:0.3rem; padding:0.35rem 0.7rem; cursor:pointer; font-size:0.95rem; }
    #goals-panel .g-box{ background:var(--dark2); border-radius:0.4rem; padding:0.6rem; display:flex; flex-direction:column; gap:0.35rem; }
    #goals-panel h3{ margin:0; font-size:1.05rem; color:var(--accent); }
    #goals-panel .g-days{ display:flex; gap:0.3rem; }
    #goals-panel .g-day{ flex:1; text-align:center; padding:0.3rem 0; border-radius:0.3rem; background:var(--dark1); border:1px solid var(--light1); font-size:0.85rem; }
    #goals-panel .g-day.done{ background:var(--light1); color:var(--dark1); }
    #goals-panel .g-day.today{ outline:2px solid var(--accent); }
    #goals-panel .g-row{ display:flex; justify-content:space-between; gap:0.5rem; font-size:0.95rem; }
    #goals-panel .g-bar{ height:0.5rem; background:var(--dark1); border-radius:0.3rem; overflow:hidden; }
    #goals-panel .g-bar i{ display:block; height:100%; background:var(--accent); }
    #goals-panel .g-tiers{ display:flex; gap:0.25rem; flex-wrap:wrap; font-size:0.75rem; }
    #goals-panel .g-tier{ padding:0 0.35rem; border-radius:0.2rem; border:1px solid var(--light1); }
    #goals-panel .g-tier.done{ background:var(--light1); color:var(--dark1); }
    #goals-panel .g-note{ font-size:0.8rem; opacity:0.75; }


    /* AFK panel inputs */
    #goals-panel input, #goals-panel select{
        background:var(--dark1); color:var(--light2); border:1px solid var(--light1);
        border-radius:0.3rem; padding:0.25rem 0.4rem; font:inherit; min-width:0; max-width:100%;
    }
    #goals-panel input[type=number]{ width:4.5rem; }
    #goals-panel input[type=checkbox]{ width:1.1rem; height:1.1rem; }
    #goals-panel .g-btn.off{ opacity:0.4; pointer-events:none; }
    #goals-panel .g-btn.danger{ background:rgb(219,91,74); color:white; }
    #goals-panel .g-btn.go{ background:rgb(90,180,110); color:white; }
    #goals-panel .g-grid{ display:grid; grid-template-columns:1fr 1fr; gap:0.3rem 0.6rem; font-size:0.95rem; }
    #goals-panel .g-bar.thin{ height:0.35rem; }

    /* admin panel */
    #admin-overlay{
        position:fixed; inset:0; background:rgba(0,0,0,0.75); z-index:100000;
        display:none; justify-content:center; align-items:flex-start;
        overflow:auto; padding:1rem; box-sizing:border-box;
    }
    #admin-panel{
        width:100%; max-width:34rem; background:var(--dark1); color:var(--light2);
        border:2px solid var(--accent); border-radius:0.6rem; padding:0.8rem;
        display:flex; flex-direction:column; gap:0.7rem;
        box-shadow:0 10px 30px rgba(0,0,0,0.6); box-sizing:border-box;
    }
    #admin-panel .admin-head{
        display:flex; justify-content:space-between; align-items:center;
        font-size:1.4rem; color:var(--accent);
    }
    #admin-panel .admin-section{
        background:var(--dark2); border-radius:0.4rem; padding:0.6rem;
        display:flex; flex-direction:column; gap:0.45rem;
    }
    #admin-panel .admin-section h3{ font-size:1.05rem; color:var(--accent); margin:0; }
    #admin-panel .admin-row{ display:flex; gap:0.35rem; flex-wrap:wrap; align-items:center; }
    #admin-panel input{
        background:var(--dark1); color:var(--light2); border:1px solid var(--light1);
        border-radius:0.3rem; padding:0.3rem 0.5rem; font:inherit; min-width:0;
    }
    #admin-panel input.grow{ flex:1 1 9rem; }
    #admin-panel input.num{ width:5rem; }
    #admin-panel .admin-btn{
        background:var(--light1); color:var(--dark1); border-radius:0.3rem;
        padding:0.35rem 0.7rem; cursor:pointer; user-select:none;
        -webkit-user-select:none; transition:0.1s; font-size:0.95rem;
    }
    #admin-panel .admin-btn:hover{ scale:1.03; }
    #admin-panel .admin-btn:active{ scale:0.95; }
    #admin-panel .admin-btn.active{ background:var(--accent); }
    #admin-panel .admin-btn.danger{ background:rgb(219,91,74); color:white; }
    #admin-panel .admin-note{ font-size:0.8rem; opacity:0.75; }
    #admin-log{
        min-height:1.4rem; font-size:0.9rem; color:var(--accent);
        background:rgba(0,0,0,0.35); border-radius:0.3rem; padding:0.3rem 0.5rem;
    }
    `;
    const el = document.createElement("style");
    el.id = "extras-style";
    el.textContent = css;
    document.head.appendChild(el);
})();


/* =====================================================================
   1) BATTLE SPEED
   ===================================================================== */

const SPEED_ICON = `<svg viewBox="0 0 24 24" fill="currentColor"><path d="M4 5v14l8-7zM12 5v14l8-7z"/></svg>`;

function getGameSpeed() { return saved.gameSpeed || 1 }

function setGameSpeed(n) {
    n = Number(n);
    if (!isFinite(n) || n <= 0) n = 1;
    saved.gameSpeed = Math.min(n, MAX_GAME_SPEED);
    updateSpeedButton();
    updateAdminSpeedButtons();
}

function cycleGameSpeed() { setGameSpeed(getGameSpeed() >= 2 ? 1 : 2) }

function createSpeedButton() {
    if (document.getElementById("speed-toggle")) return;
    const anchor = document.getElementById("auto-refight-info");
    if (!anchor || !anchor.parentNode) return;
    const btn = document.createElement("div");
    btn.id = "speed-toggle";
    btn.addEventListener("click", cycleGameSpeed);
    anchor.parentNode.insertBefore(btn, anchor);
    updateSpeedButton();
}

function updateSpeedButton() {
    const btn = document.getElementById("speed-toggle");
    if (!btn) return;
    const s = getGameSpeed();
    btn.innerHTML = `${SPEED_ICON}<span>Battle speed: ${s}x</span>`;
    btn.classList.toggle("fast", s > 1);
}


/* =====================================================================
   2) MULTI-POKEMON TRAINING
   saved.trainingPokemon  = the Lead (enemy strength is based on it)
   saved.trainingExtra    = up to 5 extra Pokemon trained alongside
   ===================================================================== */

function trainingParty() {
    const lead = saved.trainingPokemon;
    if (lead === undefined || !pkmn[lead]) return [];
    const party = [lead];
    for (const id of (saved.trainingExtra || [])) {
        if (party.length >= 6) break;
        if (!pkmn[id] || !(pkmn[id].caught > 0) || party.includes(id)) continue;
        party.push(id);
    }
    return party;
}

// saved.trainingAssign = { pokemonId: trainingKey }  (own training per Pokemon)
// Pokemon without one use the module you tap to start the session.
function trainingKeyFor(id, sessionKey) {
    const k = (saved.trainingAssign || {})[id];
    return (k && training[k]) ? k : sessionKey;
}

// Enemy difficulty follows the hardest training in the party.
function trainingSessionTier(sessionKey) {
    let tier = training[sessionKey].tier;
    for (const id of trainingParty()) tier = Math.max(tier, training[trainingKeyFor(id, sessionKey)].tier);
    return tier;
}

// Called by explore.js when the 30 waves are finished.
// Every Pokemon gets the reward of ITS OWN training (if it still qualifies).
function applyTrainingEffects() {
    const session = areas.training.currentTraining;
    extrasData().stats.trainingRuns++;
    for (const id of trainingParty()) {
        const t = training[trainingKeyFor(id, session)];
        if (!t) continue;
        if (t.condition && t.condition(id) != true) continue;
        t.effect(id);
    }
}

// Training conditions are written per Pokemon. With no argument (menu greying,
// auto-refight checks...) they now answer "does ANY party member qualify?".
(function installTrainingPartyConditions() {
    for (const k in training) {
        const t = training[k];
        if (!t.condition || t._partyWrapped) continue;
        const original = t.condition;
        t.condition = function (tid) {
            if (tid !== undefined) return original(tid);
            for (const id of trainingParty()) {
                if (original(id) == true) return true;
            }
        };
        t._partyWrapped = true;
    }
})();

function openTrainingExtraPicker() {
    dexTrainSelect = undefined;
    const menu = document.getElementById("pokedex-menu");
    menu.style.display = "flex";
    menu.style.zIndex = "200";
    dexTrainExtraSelect = true;
    updatePokedex();
}

function closeTrainingChooser() {
    const c = document.getElementById("tp-chooser");
    if (c) c.remove();
}

function openTrainingChooser(id, isLead) {
    closeTrainingChooser();
    const assigned = (saved.trainingAssign || {})[id];
    const box = document.createElement("div");
    box.id = "tp-chooser";
    const inner = document.createElement("div");
    inner.className = "tp-box";
    box.appendChild(inner);

    const title = document.createElement("div");
    title.style.cssText = "font-size:1.2rem;color:var(--accent)";
    title.textContent = `${format(id)} (Lv${pkmn[id].level}): choose its training`;
    inner.appendChild(title);

    const addOpt = (label, right, cls, onClick, color) => {
        const o = document.createElement("div");
        o.className = "tp-opt " + (cls || "");
        if (color) o.style.borderLeftColor = color;
        o.innerHTML = `<span>${label}</span><span>${right || ""}</span>`;
        if (onClick) o.addEventListener("click", onClick);
        inner.appendChild(o);
    };

    addOpt("Use the module I start", !assigned ? "selected" : "", !assigned ? "sel" : "", () => {
        delete saved.trainingAssign[id]; closeTrainingChooser(); renderTrainingParty();
    });

    for (const k in training) {
        const t = training[k];
        const ok = !t.condition || t.condition(id) == true;
        addOpt(t.name, ok ? "★".repeat(t.tier) : "not eligible", (assigned === k ? "sel " : "") + (ok ? "" : "off"),
            ok ? () => { saved.trainingAssign[id] = k; closeTrainingChooser(); renderTrainingParty(); } : null, t.color);
    }

    if (isLead) addOpt("Change lead Pokemon", "", "", () => { closeTrainingChooser(); document.getElementById("training-sprite-div").click(); });
    else addOpt("Remove from party", "", "danger", () => {
        saved.trainingExtra = (saved.trainingExtra || []).filter(x => x !== id);
        delete saved.trainingAssign[id]; closeTrainingChooser(); renderTrainingParty();
    });
    addOpt("Close", "", "", closeTrainingChooser);

    box.addEventListener("click", e => { if (e.target === box) closeTrainingChooser(); });
    document.body.appendChild(box);
}

function renderTrainingParty() {
    const header = document.getElementById("training-menu-header");
    if (!header) return;

    let box = document.getElementById("training-party");
    if (!box) {
        box = document.createElement("div");
        box.id = "training-party";
        header.appendChild(box);
    }
    box.innerHTML = "";

    if (saved.trainingPokemon === undefined) {
        box.innerHTML = `<div class="tp-hint">Tap the circle above to pick a Pokemon to train. Then add up to 5 more to train together.</div>`;
        return;
    }

    const party = trainingParty();
    saved.trainingExtra = party.slice(1); // drop stale entries
    if (!saved.trainingAssign) saved.trainingAssign = {};
    for (const id in saved.trainingAssign) {
        if (!party.includes(id) || !training[saved.trainingAssign[id]]) delete saved.trainingAssign[id];
    }

    const title = document.createElement("div");
    title.className = "tp-title";
    title.textContent = `Training party (${party.length}/6)`;
    box.appendChild(title);

    const row = document.createElement("div");
    row.className = "tp-row";
    box.appendChild(row);

    party.forEach((id, n) => {
        const slot = document.createElement("div");
        slot.className = "tp-slot";

        const chip = document.createElement("div");
        chip.className = "tp-chip" + (n === 0 ? " lead" : "");

        const img = document.createElement("img");
        img.src = pkmn[id].shiny ? `img/pkmn/shiny/${id}.png` : `img/pkmn/sprite/${id}.png`;
        if (pkmn[id].starsign && typeof starsign !== "undefined" && starsign[pkmn[id].starsign]) {
            img.style.filter = `hue-rotate(${starsign[pkmn[id].starsign].hue}deg)`;
        }
        chip.appendChild(img);

        const badge = document.createElement("span");
        badge.className = "tp-badge";
        badge.textContent = n === 0 ? `Lead Lv${pkmn[id].level}` : `Lv${pkmn[id].level}`;
        chip.appendChild(badge);
        chip.addEventListener("click", () => openTrainingChooser(id, n === 0));
        slot.appendChild(chip);

        const k = saved.trainingAssign[id];
        const cap = document.createElement("div");
        cap.className = "tp-assign" + (k ? " set" : "");
        cap.style.marginTop = "0.45rem";
        cap.textContent = k ? training[k].name : "Default";
        slot.appendChild(cap);

        row.appendChild(slot);
    });

    if (party.length < 6) {
        const add = document.createElement("div");
        add.className = "tp-chip add";
        add.textContent = "+";
        add.addEventListener("click", openTrainingExtraPicker);
        row.appendChild(add);
    }

    const hint = document.createElement("div");
    hint.className = "tp-hint";
    hint.textContent = "Tap a Pokemon to give it its own training. Pokemon on Default use the training module you tap to start. Enemy strength follows the Lead (and the hardest training).";
    box.appendChild(hint);
}

// keep the party strip in sync every time the training menu is rebuilt
(function wrapSetTrainingMenu() {
    const original = setTrainingMenu;
    window.setTrainingMenu = function () {
        original.apply(this, arguments);
        renderTrainingParty();
    };
})();


/* =====================================================================
   3) ADMIN PANEL
   Unlock: Alt+Shift+A, or open the game with #admin at the end of the URL.
   After unlock, the "Admin" and "Cheats" entries appear for this page session.
   NOTE: the passcode is bundled in browser code. This only hides local tools;
   it is not authentication and must not protect online/admin data.
   ===================================================================== */

let adminSessionUnlocked = false;
let adminBuilt = false;

function adminUnlocked() {
    return adminSessionUnlocked;
}

function tryUnlockAdmin() {
    if (saved && saved.firstTimePlaying) {
        alert("Finish the starter selection before opening the admin panel.");
        return;
    }
    if (adminUnlocked()) { openAdminPanel(); return }
    const entered = window.prompt("Admin passcode:");
    if (entered === null) return;
    if (entered !== ADMIN_PASSCODE) { alert("Wrong passcode."); return }
    adminSessionUnlocked = true;
    addAdminMenuEntry();
    openAdminPanel();
}

function lockAdmin() {
    adminSessionUnlocked = false;
    const entry = document.getElementById("menu-item-admin");
    if (entry) entry.remove();
    const ch = document.getElementById("menu-item-cheats");
    if (ch) ch.remove();
    if (afkActive()) afkStop("Admin locked.");
    closeAdminPanel();
}

function addAdminMenuEntry() {
    if (document.getElementById("menu-item-admin")) return;
    const anchor = document.getElementById("menu-item-fullscreen");
    if (!anchor || !anchor.parentNode) return;
    const entry = document.createElement("div");
    entry.className = "menu-item";
    entry.id = "menu-item-admin";
    entry.innerHTML = `<img src="img/items/key.png"><span>Admin</span>`;
    entry.addEventListener("click", openAdminPanel);
    anchor.parentNode.insertBefore(entry, anchor.nextSibling);
    addCheatsMenuEntry();
}

function adminLog(msg) {
    const el = document.getElementById("admin-log");
    if (el) el.textContent = msg;
}

function adminResolve(dict, text) {
    text = String(text || "").trim();
    if (!text) return undefined;
    if (dict[text]) return text;
    const lower = text.toLowerCase();
    for (const k in dict) if (k.toLowerCase() === lower) return k;
    return undefined;
}

function adminRefresh() {
    try { updatePokedex() } catch (e) { }
    try { updateItemBag() } catch (e) { }
    try { setTrainingMenu() } catch (e) { }
    try {
        const tm = document.getElementById("team-menu");
        if (tm && tm.style.display === "flex") setPkmnTeam();
    } catch (e) { }
    try { saveGame() } catch (e) { }
}

// ----- pokemon helpers -----
function adminSetLevel(id, target) {
    const p = pkmn[id];
    target = Math.max(1, Math.min(100, Math.floor(target)));
    if (!(p.caught > 0)) { givePkmn(p, target); return }

    while (p.level < target) {
        p.level++;
        const learnt = learnPkmnMove(p.id, p.level);
        if (learnt !== undefined && p.level % 7 === 0 && !p.movepool.includes(learnt)) p.movepool.push(learnt);
    }
    if (p.level > target) p.level = target;
    PokemonMovePlanner.applyBestMoves(p, p.level, move);
    p.exp = 0;

    // same level-up evolution unlock the game does
    try {
        const evo = p.evolve && p.evolve()[1];
        if (evo && evo.level > 0 && p.level >= evo.level && pkmn[evo.pkmn.id].caught === 0) givePkmn(pkmn[evo.pkmn.id], 1);
    } catch (e) { }
}

function adminMaxIvs(id) {
    const p = pkmn[id];
    if (!p.ivs) p.ivs = {};
    for (const k of ["hp", "atk", "satk", "def", "sdef", "spe"]) p.ivs[k] = 6;
    p.dictionaryTagIvSum = 36;
}

function adminCaughtList() {
    return Object.keys(pkmn).filter(id => pkmn[id].caught > 0);
}

// ----- panel -----
function buildAdminPanel() {
    if (adminBuilt) return;
    adminBuilt = true;

    const overlay = document.createElement("div");
    overlay.id = "admin-overlay";

    const quickIds = ["rareCandy", "bottleCap", "goldenBottleCap", "timeCandy", "autoRefightTicket"].filter(id => item[id]);
    const quickButtons = quickIds.map(id =>
        `<div class="admin-btn" data-act="itemQuick" data-id="${id}" data-n="100">${format(id)} +100</div>`).join("");

    overlay.innerHTML = `
    <div id="admin-panel">
        <div class="admin-head"><span>Admin Panel</span><div class="admin-btn" data-act="close">Close</div></div>

        <div class="admin-section">
            <h3>Battle speed</h3>
            <div class="admin-row" id="admin-speed-row">
                ${[1, 2, 3, 5, 10].map(n => `<div class="admin-btn" data-act="speed" data-v="${n}">${n}x</div>`).join("")}
            </div>
            <div class="admin-note">Players get the 1x / 2x button in battle. Higher speeds are admin only.</div>
        </div>

        <div class="admin-section">
            <h3>Pokemon</h3>
            <div class="admin-row">
                <input id="admin-pkmn" class="grow" list="admin-pkmn-list" placeholder="Pokemon or form ID (e.g. pikachu)" autocomplete="off">
                <input id="admin-level" class="num" type="number" min="1" max="100" value="100" title="Level">
            </div>
            <div class="admin-note">All ${Object.keys(pkmn).length} catalog entries are searchable, including hidden and unobtainable forms. New player-owned Pokemon receive the strongest level-eligible damaging moves automatically. This panel only changes the local offline save, not multiplayer permissions.</div>
            <div class="admin-row">
                <div class="admin-btn" data-act="pkGive">Grant / best moves</div>
                <div class="admin-btn" data-act="pkOptimize">Best moves now</div>
                <div class="admin-btn" data-act="pkLevel">Set level</div>
                <div class="admin-btn" data-act="pkIvs">Max IVs</div>
                <div class="admin-btn" data-act="pkShiny">Toggle shiny</div>
            </div>
            <div class="admin-row">
                <div class="admin-btn" data-act="allLevel">All caught: Lv 100</div>
                <div class="admin-btn" data-act="allIvs">All caught: Max IVs</div>
                <div class="admin-btn danger" data-act="catchAll">Catch all obtainable: Lv 1</div>
                <div class="admin-btn danger" data-act="catchAllCatalog">Grant full catalog</div>
            </div>
        </div>

        <div class="admin-section">
            <h3>Items</h3>
            <div class="admin-row">
                <input id="admin-item" class="grow" list="admin-item-list" placeholder="Item name (e.g. rareCandy)" autocomplete="off">
                <input id="admin-amount" class="num" type="number" min="0" value="100" title="Amount">
            </div>
            <div class="admin-row">
                <div class="admin-btn" data-act="itemAdd">Add</div>
                <div class="admin-btn" data-act="itemSet">Set exactly</div>
            </div>
            <div class="admin-row">${quickButtons}</div>
        </div>

        <div class="admin-section">
            <h3>Training and progress</h3>
            <div class="admin-row">
                <div class="admin-btn" data-act="trainSkip">Skip to last training wave</div>
                <div class="admin-btn" data-act="trainClear">Clear extra training Pokemon</div>
                <div class="admin-btn danger" data-act="vsUnlock">Mark all VS trainers defeated</div>
            </div>
        </div>

        <div class="admin-section">
            <div class="admin-row">
                <div class="admin-btn" data-act="afk">Open AFK Grinding</div>
                <div class="admin-btn" data-act="save">Save now</div>
                <div class="admin-btn" data-act="dailyReset">Re-claim daily reward</div>
                <div class="admin-btn danger" data-act="lock">Lock admin</div>
            </div>
        </div>

        <div id="admin-log"></div>
        <datalist id="admin-pkmn-list"></datalist>
        <datalist id="admin-item-list"></datalist>
    </div>`;

    document.body.appendChild(overlay);

    // fill search lists
    document.getElementById("admin-pkmn-list").innerHTML =
        Object.keys(pkmn).map(id => `<option value="${id}"></option>`).join("");
    document.getElementById("admin-item-list").innerHTML =
        Object.keys(item).map(id => `<option value="${id}"></option>`).join("");

    overlay.addEventListener("click", e => {
        if (e.target === overlay) { closeAdminPanel(); return }
        const btn = e.target.closest("[data-act]");
        if (btn) adminAction(btn.dataset.act, btn.dataset);
    });
}

function updateAdminSpeedButtons() {
    const row = document.getElementById("admin-speed-row");
    if (!row) return;
    for (const b of row.querySelectorAll("[data-v]")) {
        b.classList.toggle("active", Number(b.dataset.v) === getGameSpeed());
    }
}

function openAdminPanel() {
    if (!adminUnlocked()) { tryUnlockAdmin(); return }
    if (saved && saved.firstTimePlaying) {
        adminLog("Finish the starter selection before using admin tools.");
        return;
    }
    buildAdminPanel();
    document.getElementById("admin-overlay").style.display = "flex";
    updateAdminSpeedButtons();
    adminLog(saved.firstTimePlaying ? "Pick your starter Pokemon first, saving is off until then." : "Ready.");
}

function closeAdminPanel() {
    const o = document.getElementById("admin-overlay");
    if (o) o.style.display = "none";
}

function adminPickPkmn() {
    const id = adminResolve(pkmn, document.getElementById("admin-pkmn").value);
    if (!id) adminLog("Type a valid Pokemon name first.");
    return id;
}

function adminPickItem() {
    const id = adminResolve(item, document.getElementById("admin-item").value);
    if (!id) adminLog("Type a valid item name first.");
    return id;
}

function adminLevelInput() {
    const n = Number(document.getElementById("admin-level").value);
    return isFinite(n) && n > 0 ? Math.min(100, Math.floor(n)) : 100;
}

function adminAmountInput() {
    const n = Number(document.getElementById("admin-amount").value);
    return isFinite(n) && n >= 0 ? Math.floor(n) : 0;
}

function adminAction(act, data) {
    let id;
    switch (act) {
        case "close": closeAdminPanel(); return;
        case "lock": lockAdmin(); return;

        case "speed":
            setGameSpeed(data.v);
            adminLog(`Battle speed set to ${getGameSpeed()}x.`);
            return;

        case "pkGive":
            if (!(id = adminPickPkmn())) return;
            if (pkmn[id].caught > 0) adminSetLevel(id, adminLevelInput());
            else givePkmn(pkmn[id], adminLevelInput());
            adminLog(`${format(id)} is now level ${pkmn[id].level} with its best available moves.`);
            break;

        case "pkLevel":
            if (!(id = adminPickPkmn())) return;
            adminSetLevel(id, adminLevelInput());
            adminLog(`${format(id)} is now level ${pkmn[id].level} with its best available moves.`);
            break;

        case "pkOptimize":
            if (!(id = adminPickPkmn())) return;
            if (!(pkmn[id].caught > 0)) { adminLog(`${format(id)} is not caught yet. Use Grant / best moves first.`); return }
            const bestMoves = PokemonMovePlanner.applyBestMoves(pkmn[id], pkmn[id].level, move);
            adminLog(`${format(id)} moves optimized: ${bestMoves.map(moveId => format(moveId)).join(", ") || "no damaging moves available"}.`);
            break;

        case "pkIvs":
            if (!(id = adminPickPkmn())) return;
            if (!(pkmn[id].caught > 0)) { adminLog(`${format(id)} is not caught yet.`); return }
            adminMaxIvs(id);
            adminLog(`${format(id)} now has max IVs.`);
            break;

        case "pkShiny":
            if (!(id = adminPickPkmn())) return;
            pkmn[id].shiny = !pkmn[id].shiny;
            adminLog(`${format(id)} shiny: ${pkmn[id].shiny ? "on" : "off"}.`);
            break;

        case "allLevel": {
            const list = adminCaughtList();
            if (!window.confirm(`Set all ${list.length} caught Pokemon to level 100?`)) return;
            for (const pid of list) adminSetLevel(pid, 100);
            adminLog(`${list.length} Pokemon set to level 100.`);
            break;
        }

        case "allIvs": {
            const list = adminCaughtList();
            if (!window.confirm(`Give max IVs to all ${list.length} caught Pokemon?`)) return;
            for (const pid of list) adminMaxIvs(pid);
            adminLog(`${list.length} Pokemon now have max IVs.`);
            break;
        }

        case "catchAll": {
            const list = Object.keys(pkmn).filter(pid => !(pkmn[pid].caught > 0) && pkmn[pid].tagObtainedIn !== "unobtainable");
            if (!window.confirm(`Catch ${list.length} missing Pokemon at level 1?`)) return;
            for (const pid of list) givePkmn(pkmn[pid], 1, { skipPokedexUpdate: true });
            adminLog(`Caught ${list.length} obtainable Pokemon at level 1.`);
            break;
        }

        case "catchAllCatalog": {
            const list = Object.keys(pkmn).filter(pid => !(pkmn[pid].caught > 0));
            if (!list.length) { adminLog("Every catalog Pokemon is already caught."); return }
            const level = adminLevelInput();
            if (!window.confirm(`Grant all ${list.length} missing Pokemon/forms, including hidden and unobtainable entries, at level ${level}? This changes only the local save and may be difficult to undo without resetting progress.`)) return;
            for (const pid of list) givePkmn(pkmn[pid], level, { skipPokedexUpdate: true });
            adminLog(`Granted ${list.length} catalog Pokemon/forms at level ${level}.`);
            break;
        }

        case "itemAdd":
            if (!(id = adminPickItem())) return;
            item[id].got = (item[id].got || 0) + adminAmountInput();
            adminLog(`${format(id)}: ${item[id].got}`);
            break;

        case "itemSet":
            if (!(id = adminPickItem())) return;
            item[id].got = adminAmountInput();
            adminLog(`${format(id)}: ${item[id].got}`);
            break;

        case "itemQuick":
            id = data.id;
            if (!item[id]) return;
            item[id].got = (item[id].got || 0) + Number(data.n);
            adminLog(`${format(id)}: ${item[id].got}`);
            break;

        case "trainSkip":
            if (saved.currentArea !== areas.training.id) { adminLog("You are not in a training session."); return }
            currentTrainingWave = Math.min(currentTrainingWave, 1);
            try { document.getElementById("training-indicator-counter").textContent = `Remaining: ${currentTrainingWave}` } catch (e) { }
            adminLog("Defeat the next enemy to finish training.");
            return;

        case "trainClear":
            saved.trainingExtra = [];
            saved.trainingAssign = {};
            adminLog("Extra training Pokemon cleared.");
            break;

        case "vsUnlock": {
            const list = Object.keys(areas).filter(k => areas[k].type === "vs" && !areas[k].defeated);
            if (!window.confirm(`Mark ${list.length} VS trainers as defeated?`)) return;
            for (const k of list) areas[k].defeated = true;
            adminLog(`${list.length} VS trainers marked as defeated.`);
            break;
        }

        case "afk":
            closeAdminPanel();
            openAfkPanel();
            return;

        case "dailyReset":
            extrasData().daily.last = "";
            maybeClaimDaily();
            adminLog("Daily reward re-claimed.");
            return;

        case "save":
            if (saved.firstTimePlaying) { adminLog("Pick your starter Pokemon first."); return }
            saveGame();
            adminLog("Game saved.");
            return;

        default: return;
    }
    adminRefresh();
}

// keyboard shortcut: Alt+Shift+A
document.addEventListener("keydown", e => {
    if (e.altKey && e.shiftKey && e.code === "KeyA") {
        e.preventDefault();
        const o = document.getElementById("admin-overlay");
        if (o && o.style.display === "flex") closeAdminPanel();
        else tryUnlockAdmin();
    }
});



/* =====================================================================
   4) NOTIFICATIONS, DAILY STREAK, GOALS, KILL STREAK
   Data lives in saved.stats / saved.goals / saved.daily (saved with the game).
   ===================================================================== */

function toast(msg, ms = 4000) {
    let wrap = document.getElementById("xtoast-wrap");
    if (!wrap) {
        wrap = document.createElement("div");
        wrap.id = "xtoast-wrap";
        document.body.appendChild(wrap);
    }
    const t = document.createElement("div");
    t.className = "xtoast";
    t.textContent = msg;
    wrap.appendChild(t);
    setTimeout(() => t.classList.add("out"), ms);
    setTimeout(() => t.remove(), ms + 500);
}

function extrasData() {
    saved.stats ??= { kills: 0, bestStreak: 0, trainingRuns: 0 };
    saved.goals ??= { claimed: {} };
    saved.daily ??= { last: "", streak: 0, best: 0 };
    return saved;
}

// rewards = [[itemId, amount], ...]; unknown items are skipped
function giveRewards(rewards) {
    const parts = [];
    for (const [id, n] of rewards) {
        if (!item[id]) continue;
        item[id].got = (item[id].got || 0) + n;
        parts.push(`${n}x ${format(id)}`);
    }
    try { updateItemBag() } catch (e) { }
    return parts.join(", ");
}

// ----- kill streak -----
let killStreak = 0;

function updateStreakBadge() {
    const b = document.getElementById("streak-badge");
    if (!b) return;
    if (killStreak < 2) { b.style.display = "none"; return }
    b.style.display = "flex";
    const next = (Math.floor(killStreak / 100) + 1) * 100;
    b.textContent = `Kill streak: ${killStreak} (bonus at ${next})`;
}

function resetKillStreak() {
    killStreak = 0;
    updateStreakBadge();
}

function onWildDefeated() {
    const d = extrasData();
    d.stats.kills++;
    killStreak++;
    if (killStreak > d.stats.bestStreak) d.stats.bestStreak = killStreak;
    if (killStreak % 100 === 0) {
        const text = giveRewards([["rareCandy", 1 + Math.floor(killStreak / 100) - 1]]);
        if (text) toast(`${killStreak} kill streak! +${text}`);
    }
    updateStreakBadge();
    if (typeof afkQuickCheck === "function") afkQuickCheck();
}

(function wrapLeaveCombat() {
    const original = leaveCombat;
    window.leaveCombat = function () {
        try { afkOnRunEnd() } catch (e) { console.error("afk", e) }
        resetKillStreak();
        return original.apply(this, arguments);
    };
})();

function createStreakBadge() {
    if (document.getElementById("streak-badge")) return;
    const anchor = document.getElementById("speed-toggle") || document.getElementById("auto-refight-info");
    if (!anchor || !anchor.parentNode) return;
    const b = document.createElement("div");
    b.id = "streak-badge";
    anchor.parentNode.insertBefore(b, anchor);
}

// ----- daily login streak (7 day cycle) -----
const DAILY_REWARDS = [
    [["rareCandy", 2]],
    [["bottleCap", 2]],
    [["rareCandy", 4]],
    [["timeCandy", 2], ["rareCandy", 2]],
    [["bottleCap", 5]],
    [["rareCandy", 6]],
    [["goldenBottleCap", 1], ["rareCandy", 10]],
];

function dateKey(offsetDays = 0) {
    const d = new Date();
    d.setDate(d.getDate() + offsetDays);
    return d.getFullYear() + "-" + String(d.getMonth() + 1).padStart(2, "0") + "-" + String(d.getDate()).padStart(2, "0");
}

function maybeClaimDaily() {
    if (saved.firstTimePlaying) return;
    const d = extrasData().daily;
    const today = dateKey();
    if (d.last === today) return;
    d.streak = d.last === dateKey(-1) ? d.streak + 1 : 1;
    d.best = Math.max(d.best || 0, d.streak);
    d.last = today;
    const text = giveRewards(DAILY_REWARDS[(d.streak - 1) % 7]);
    toast(`Day ${d.streak} login streak! +${text}`, 5500);
    try { saveGame() } catch (e) { }
}

// ----- goals (tiered, rewards are claimed automatically) -----
const GOAL_GROUPS = [
    { id: "kills", name: "Battler", desc: "Defeat Pokemon", value: () => extrasData().stats.kills,
      tiers: [[100, [["rareCandy", 2]]], [500, [["rareCandy", 5]]], [2500, [["rareCandy", 10], ["bottleCap", 2]]], [10000, [["rareCandy", 25], ["bottleCap", 5]]], [50000, [["goldenBottleCap", 1], ["rareCandy", 50]]]] },
    { id: "caught", name: "Collector", desc: "Pokemon caught", value: () => Object.values(pkmn).filter(p => p.caught > 0).length,
      tiers: [[10, [["rareCandy", 3]]], [50, [["rareCandy", 8]]], [100, [["bottleCap", 3]]], [250, [["rareCandy", 20], ["bottleCap", 5]]], [500, [["goldenBottleCap", 1]]], [1000, [["goldenBottleCap", 3]]]] },
    { id: "lv100", name: "Max Power", desc: "Pokemon at level 100", value: () => Object.values(pkmn).filter(p => p.caught > 0 && p.level >= 100).length,
      tiers: [[1, [["bottleCap", 2]]], [5, [["bottleCap", 5]]], [25, [["goldenBottleCap", 1]]], [100, [["goldenBottleCap", 3]]]] },
    { id: "shiny", name: "Shiny Hunter", desc: "Shiny Pokemon owned", value: () => Object.values(pkmn).filter(p => p.caught > 0 && p.shiny).length,
      tiers: [[1, [["rareCandy", 5]]], [5, [["bottleCap", 5]]], [25, [["goldenBottleCap", 2]]]] },
    { id: "training", name: "Trainer", desc: "Training sessions finished", value: () => extrasData().stats.trainingRuns,
      tiers: [[1, [["rareCandy", 2]]], [10, [["rareCandy", 8]]], [50, [["bottleCap", 5]]], [200, [["goldenBottleCap", 2]]]] },
    { id: "streak", name: "Unstoppable", desc: "Best kill streak", value: () => extrasData().stats.bestStreak,
      tiers: [[50, [["rareCandy", 3]]], [200, [["rareCandy", 10]]], [500, [["bottleCap", 5]]], [1000, [["goldenBottleCap", 1]]]] },
    { id: "recycled", name: "Recycler", desc: "Duplicates and spares recycled", value: () => extrasData().stats.recycled || 0,
      tiers: [[25, [["rareCandy", 3]]], [250, [["bottleCap", 3]]], [2500, [["goldenBottleCap", 1]]]] },
    { id: "login", name: "Regular", desc: "Best daily login streak", value: () => extrasData().daily.best || 0,
      tiers: [[3, [["rareCandy", 3]]], [7, [["bottleCap", 3]]], [14, [["rareCandy", 15]]], [30, [["goldenBottleCap", 2]]]] },
];

function checkGoals() {
    if (saved.firstTimePlaying) return;
    const claimed = extrasData().goals.claimed;
    const messages = [];
    for (const g of GOAL_GROUPS) {
        const v = g.value();
        for (const [target, rewards] of g.tiers) {
            const key = `${g.id}:${target}`;
            if (claimed[key] || v < target) continue;
            claimed[key] = true;
            const text = giveRewards(rewards);
            messages.push(`Goal: ${g.name} ${target}! +${text}`);
        }
    }
    if (!messages.length) return;
    if (messages.length <= 3) messages.forEach(m => toast(m, 5000));
    else toast(`${messages.length} goals completed! Check the Goals menu.`, 5500);
    try { saveGame() } catch (e) { }
}

function tickProgress() {
    try {
        maybeClaimDaily();
        if (saved.autoRecycle && !saved.firstTimePlaying) {
            const r = recycleDuplicates();
            if (r.n) toast(`Auto-recycled ${r.n} duplicate${r.n > 1 ? "s" : ""}: +${r.text}`, 3500);
        }
        checkGoals();
    } catch (e) { console.error("extras tick", e) }
}

function renderGoalsPanel() {
    const d = extrasData();
    const claimed = d.goals.claimed;
    const dayIdx = d.daily.last === dateKey() ? (d.daily.streak - 1) % 7 : -1;
    const el = document.getElementById("goals-panel");
    const days = [1, 2, 3, 4, 5, 6, 7].map(n =>
        `<div class="g-day ${dayIdx >= n - 1 ? "done" : ""} ${dayIdx === n - 1 ? "today" : ""}">Day ${n}</div>`).join("");
    const groups = GOAL_GROUPS.map(g => {
        const v = g.value();
        const next = g.tiers.find(([t]) => !claimed[`${g.id}:${t}`]);
        const pct = next ? Math.min(100, Math.floor(v / next[0] * 100)) : 100;
        const tiers = g.tiers.map(([t]) => `<span class="g-tier ${claimed[`${g.id}:${t}`] ? "done" : ""}">${t.toLocaleString()}</span>`).join("");
        return `<div class="g-box">
            <div class="g-row"><span>${g.name}: ${g.desc}</span><span>${v.toLocaleString()}${next ? " / " + next[0].toLocaleString() : " (all done)"}</span></div>
            <div class="g-bar"><i style="width:${pct}%"></i></div>
            <div class="g-tiers">${tiers}</div></div>`;
    }).join("");
    el.innerHTML = `
        <div class="g-head"><span>Goals</span><div class="g-btn" data-g="close">Close</div></div>
        <div class="g-box"><h3>Daily login: ${d.daily.streak || 0} day streak</h3><div class="g-days">${days}</div>
            <div class="g-note">Come back every day. Day 7 gives a Golden Bottle Cap, then the cycle repeats. Missing a day resets the streak.</div></div>
        <div class="g-box"><h3>Lifetime stats</h3>
            <div class="g-row"><span>Pokemon defeated</span><span>${d.stats.kills.toLocaleString()}</span></div>
            <div class="g-row"><span>Best kill streak</span><span>${d.stats.bestStreak.toLocaleString()}</span></div>
            <div class="g-row"><span>Training sessions</span><span>${d.stats.trainingRuns.toLocaleString()}</span></div>
            <div class="g-note">Every 100 kills in a row without leaving combat gives bonus Rare Candies. Goal rewards are added automatically.</div></div>
        ${groups}`;
}

function ensureGoalsOverlay() {
    let o = document.getElementById("goals-overlay");
    if (o) return o;
    o = document.createElement("div");
    o.id = "goals-overlay";
    o.innerHTML = `<div id="goals-panel"></div>`;
    o.addEventListener("click", e => {
        if (e.target === o || (e.target.dataset && e.target.dataset.g === "close")) { o.style.display = "none"; return }
        const evoBtn = e.target.closest && e.target.closest("[data-evo]");
        if (evoBtn) evolveAction(evoBtn.dataset.evo);
        const cleanBtn = e.target.closest && e.target.closest("[data-clean]");
        if (cleanBtn) cleanAction(cleanBtn.dataset.clean);
        const afkBtn = e.target.closest && e.target.closest("[data-afk]");
        if (afkBtn) afkAction(afkBtn.dataset.afk);
    });
    o.addEventListener("change", e => { if (e.target.dataset && e.target.dataset.cfg) afkReadConfig(); });
    document.body.appendChild(o);
    return o;
}

function openGoalsPanel() {
    const o = ensureGoalsOverlay();
    renderGoalsPanel();
    o.style.display = "flex";
}

function addGoalsMenuEntry() {
    if (document.getElementById("menu-item-goals")) return;
    const anchor = document.getElementById("menu-item-fullscreen");
    if (!anchor || !anchor.parentNode) return;
    const entry = document.createElement("div");
    entry.className = "menu-item";
    entry.id = "menu-item-goals";
    entry.innerHTML = `<img src="img/items/rareCandy.png"><span>Goals</span>`;
    entry.addEventListener("click", openGoalsPanel);
    anchor.parentNode.insertBefore(entry, anchor);
}


/* =====================================================================
   5) EVOLUTIONS: carry progress over to the evolved form
   In this game an evolution is a separate Pokemon that starts at level 1.
   evolutionCarryOver() is called by the game whenever it unlocks one, and
   the "Evolve" menu fixes evolutions you already unlocked.
   ===================================================================== */

const IV_KEYS = ["hp", "atk", "satk", "def", "sdef", "spe"];

function evolutionTargets(preId) {
    const p = pkmn[preId];
    if (!p || typeof p.evolve !== "function") return [];
    try {
        return Object.values(p.evolve()).filter(e => e && e.pkmn && pkmn[e.pkmn.id])
            .map(e => ({ evoId: e.pkmn.id, level: e.level, item: e.item }));
    } catch (err) { return [] }
}

// copies level + best IVs from the pre-evolution to the (already unlocked) evolution
function evolutionCarryOver(preId, evoId) {
    const pre = pkmn[preId], evo = pkmn[evoId];
    if (!pre || !evo || !(evo.caught > 0)) return false;
    let changed = false;
    if (pre.level > evo.level) { adminSetLevel(evoId, pre.level); changed = true }
    if (pre.ivs && evo.ivs) {
        for (const k of IV_KEYS) {
            if ((pre.ivs[k] || 0) > (evo.ivs[k] || 0)) { evo.ivs[k] = pre.ivs[k]; changed = true }
        }
        evo.dictionaryTagIvSum = IV_KEYS.reduce((a, k) => a + (evo.ivs[k] || 0), 0);
    }
    return changed;
}

function evolutionPairs() {
    const pairs = [];
    for (const id in pkmn) {
        const p = pkmn[id];
        if (!(p.caught > 0)) continue;
        for (const t of evolutionTargets(id)) {
            const evo = pkmn[t.evoId];
            const unlocked = evo.caught > 0;
            const levelReached = t.level > 0 && p.level >= t.level;
            if (!unlocked && !levelReached) continue;
            const ivGain = !!(p.ivs && evo.ivs && IV_KEYS.some(k => (p.ivs[k] || 0) > (evo.ivs[k] || 0)));
            if (unlocked && !(p.level > evo.level) && !ivGain) continue;
            pairs.push({ pre: id, evo: t.evoId, unlocked, levelGain: p.level > evo.level, ivGain });
        }
    }
    return pairs;
}

function applyEvolutionPair(pair) {
    if (!(pkmn[pair.evo].caught > 0)) givePkmn(pkmn[pair.evo], 1);
    evolutionCarryOver(pair.pre, pair.evo);
}

function evolveAll() {
    let total = 0;
    for (let pass = 0; pass < 8; pass++) { // chains: A -> B -> C need a few passes
        const pairs = evolutionPairs();
        if (!pairs.length) break;
        pairs.forEach(applyEvolutionPair);
        total += pairs.length;
    }
    return total;
}

function evolveAction(cmd) {
    if (cmd === "all") {
        const n = evolveAll();
        toast(n ? `Evolution progress carried over (${n} transfers).` : "Nothing to transfer.");
    } else if (cmd.startsWith("one:")) {
        const [, pre, evo] = cmd.split(":");
        applyEvolutionPair({ pre, evo });
        toast(`${format(evo)} now matches ${format(pre)}.`);
    }
    try { updatePokedex() } catch (e) { }
    try { saveGame() } catch (e) { }
    renderEvolvePanel();
}

function renderEvolvePanel() {
    const el = document.getElementById("goals-panel");
    const pairs = evolutionPairs();
    const rows = pairs.slice(0, 60).map(pr => {
        const pre = pkmn[pr.pre], evo = pkmn[pr.evo];
        const changes = [];
        if (!pr.unlocked) changes.push(`unlock at Lv${pre.level}`);
        else if (pr.levelGain) changes.push(`Lv${evo.level} to Lv${pre.level}`);
        if (pr.ivGain) changes.push("better IVs");
        return `<div class="g-box"><div class="g-row">
            <span>${format(pr.pre)} &rarr; ${format(pr.evo)}<br><small>${changes.join(", ")}</small></span>
            <span class="g-btn" data-evo="one:${pr.pre}:${pr.evo}">Transfer</span></div></div>`;
    }).join("");
    el.innerHTML = `
        <div class="g-head"><span>Evolve</span><div class="g-btn" data-g="close">Close</div></div>
        <div class="g-box"><h3>Carry progress to evolutions</h3>
            <div class="g-note">Evolutions are separate Pokemon that start at level 1. This copies the level and the best IVs from the earlier form onto its evolution (the earlier form is kept). It also happens automatically whenever the game unlocks a new evolution.</div>
            <div class="g-row"><span>${pairs.length} ready</span>${pairs.length ? `<span class="g-btn" data-evo="all">Transfer all</span>` : ""}</div></div>
        ${rows || `<div class="g-box"><div class="g-note">Everything is up to date.</div></div>`}
        ${pairs.length > 60 ? `<div class="g-note">${pairs.length - 60} more not shown. Transfer all covers them.</div>` : ""}`;
}

function openEvolvePanel() {
    const o = ensureGoalsOverlay();
    renderEvolvePanel();
    o.style.display = "flex";
}

function addEvolveMenuEntry() {
    if (document.getElementById("menu-item-evolve")) return;
    const anchor = document.getElementById("menu-item-fullscreen");
    if (!anchor || !anchor.parentNode) return;
    const entry = document.createElement("div");
    entry.className = "menu-item";
    entry.id = "menu-item-evolve";
    entry.innerHTML = `<img src="img/items/linkStone.png"><span>Evolve</span>`;
    entry.addEventListener("click", openEvolvePanel);
    anchor.parentNode.insertBefore(entry, anchor);
}


/* =====================================================================
   6) TWO STARTERS: pick one of the game starters, then a classic Kanto one
   ===================================================================== */

const GAME_STARTERS = ["litten", "turtwig", "froakie"];
const CLASSIC_STARTERS = [
    { id: "bulbasaur", name: "Bulbasaur", type: "Grass Type", item: "miracleSeed" },
    { id: "charmander", name: "Charmander", type: "Fire Type", item: "charcoal" },
    { id: "squirtle", name: "Squirtle", type: "Water Type", item: "mysticWater" },
];

function showSecondStarterPicker() {
    const menu = document.getElementById("starter-menu");
    if (!menu || !saved.secondStarterPending) return;
    menu.style.pointerEvents = "auto";
    menu.style.animation = "";
    menu.innerHTML = `<span>Select a second starter!</span><div class="starter-list">` +
        CLASSIC_STARTERS.map(c => `<div data-pkmn="${c.id}"><img src="img/pkmn/sprite/${c.id}.png">${c.name}<br>${c.type}</div>`).join("") +
        `<span style="color: white; background: transparent; padding: 0 2rem;">Classic Kanto starters. You keep both!</span></div>`;
    menu.style.display = "flex";
    for (const div of menu.querySelectorAll(".starter-list div")) {
        div.addEventListener("click", () => {
            const c = CLASSIC_STARTERS.find(x => x.id === div.dataset.pkmn);
            if (!c || !saved.secondStarterPending) return;
            menu.style.pointerEvents = "none";
            if (item[c.item]) item[c.item].got++;
            givePkmn(pkmn[c.id], 10);
            saved.secondStarterPending = false;
            saved.secondStarterDone = true;
            menu.style.display = "none";
            try { saveGame() } catch (e) { }
            try { updatePokedex() } catch (e) { }
            toast(`${c.name} joined you too!`);
        });
    }
}

(function wrapGivePkmnForStarters() {
    const original = givePkmn;
    window.givePkmn = function (poke) {
        const result = original.apply(this, arguments);
        try {
            if (saved.firstTimePlaying && !saved.secondStarterDone && poke && GAME_STARTERS.includes(poke.id)) {
                saved.secondStarterPending = true;
                setTimeout(showSecondStarterPicker, 450);
            }
        } catch (e) { }
        return result;
    };
})();


/* =====================================================================
   7) CLEAN UP: recycle duplicates, release spare Pokemon
   - "caught" is a counter that goes up on every catch or egg hatch, and
     nothing uses the extra copies, so extras can be turned into candy.
   - A spare is an earlier evolution form that is fully replaced by its
     evolution(s): same or better level and IVs, not shiny, not on any team.
   - Releasing only sets caught to 0 (level, moves and IVs are kept), so
     catching it again brings everything back.
   ===================================================================== */

const RECYCLE_REWARD = [["rareCandy", 1]]; // per extra copy
const RELEASE_REWARD = [["rareCandy", 2]]; // per released spare

function scaleRewards(rewards, n) { return rewards.map(([id, a]) => [id, a * n]) }

function duplicateList() {
    const list = [];
    for (const id in pkmn) if (pkmn[id].caught > 1) list.push({ id, extra: pkmn[id].caught - 1 });
    return list.sort((a, b) => b.extra - a.extra);
}

function protectedPokemon() {
    const set = new Set();
    try { for (const s in team) if (team[s] && team[s].pkmn) set.add(team[s].pkmn.id) } catch (e) { }
    try {
        for (const t in saved.previewTeams) for (const slot in saved.previewTeams[t]) {
            const id = saved.previewTeams[t][slot] && saved.previewTeams[t][slot].pkmn;
            if (id) set.add(typeof id === "string" ? id : id.id);
        }
    } catch (e) { }
    try { trainingParty().forEach(id => set.add(id)) } catch (e) { }
    GAME_STARTERS.forEach(id => set.add(id));
    CLASSIC_STARTERS.forEach(c => set.add(c.id));
    return set;
}

function spareList() {
    const keep = protectedPokemon();
    const list = [];
    for (const id in pkmn) {
        const p = pkmn[id];
        if (!(p.caught > 0) || p.shiny || keep.has(id)) continue;
        const targets = evolutionTargets(id).filter(t => !/^(mega|primal)/.test(t.evoId) && !/Gmax$/.test(t.evoId));
        if (!targets.length) continue;
        const replaced = targets.every(t => {
            const evo = pkmn[t.evoId];
            if (!(evo.caught > 0) || evo.level < p.level) return false;
            return !IV_KEYS.some(k => ((p.ivs && p.ivs[k]) || 0) > ((evo.ivs && evo.ivs[k]) || 0));
        });
        if (replaced) list.push(id);
    }
    return list;
}

function recycleDuplicates(ids) {
    let copies = 0;
    for (const { id, extra } of duplicateList()) {
        if (ids && !ids.includes(id)) continue;
        pkmn[id].caught = 1;
        copies += extra;
    }
    if (!copies) return { n: 0, text: "" };
    extrasData().stats.recycled = (extrasData().stats.recycled || 0) + copies;
    return { n: copies, text: giveRewards(scaleRewards(RECYCLE_REWARD, copies)) };
}

function releaseSpares(ids) {
    const valid = spareList().filter(id => !ids || ids.includes(id));
    for (const id of valid) pkmn[id].caught = 0;
    if (!valid.length) return { n: 0, text: "" };
    extrasData().stats.recycled = (extrasData().stats.recycled || 0) + valid.length;
    return { n: valid.length, text: giveRewards(scaleRewards(RELEASE_REWARD, valid.length)) };
}

function cleanAction(cmd) {
    let msg = "";
    if (cmd === "auto") {
        saved.autoRecycle = !saved.autoRecycle;
        msg = `Auto-recycle ${saved.autoRecycle ? "on" : "off"}.`;
        if (saved.autoRecycle) { const r = recycleDuplicates(); if (r.n) msg += ` ${r.n} duplicates recycled: +${r.text}`; }
    } else if (cmd === "dupAll") {
        const r = recycleDuplicates();
        msg = r.n ? `Recycled ${r.n} duplicates: +${r.text}` : "No duplicates.";
    } else if (cmd.startsWith("dup:")) {
        const r = recycleDuplicates([cmd.slice(4)]);
        msg = r.n ? `Recycled ${r.n}: +${r.text}` : "Nothing to recycle.";
    } else if (cmd === "spareAll") {
        const n = spareList().length;
        if (!n) msg = "No spare Pokemon.";
        else if (!window.confirm(`Release ${n} spare Pokemon? They leave your Pokedex until you catch them again (their level and IVs are kept). Backing up your save first is a good idea.`)) return;
        else { const r = releaseSpares(); msg = `Released ${r.n} spares: +${r.text}`; }
    } else if (cmd.startsWith("spare:")) {
        const r = releaseSpares([cmd.slice(6)]);
        msg = r.n ? `Released ${format(cmd.slice(6))}: +${r.text}` : "Cannot release that one.";
    } else if (cmd === "backup") {
        try { exportData(); msg = "Backup downloaded." } catch (e) { msg = "Backup failed, use Settings > Export Data." }
    }
    if (msg) toast(msg, 4500);
    try { updatePokedex() } catch (e) { }
    try { saveGame() } catch (e) { }
    renderCleanupPanel();
}

function renderCleanupPanel() {
    const el = document.getElementById("goals-panel");
    if (!el) return;
    const dups = duplicateList();
    const extras = dups.reduce((a, d) => a + d.extra, 0);
    const spares = spareList();
    const dupRows = dups.slice(0, 40).map(d => `<div class="g-box"><div class="g-row">
        <span>${format(d.id)} x${pkmn[d.id].caught} (${d.extra} extra)</span>
        <span class="g-btn" data-clean="dup:${d.id}">Recycle</span></div></div>`).join("");
    const spareRows = spares.slice(0, 60).map(id => `<div class="g-box"><div class="g-row">
        <span>${format(id)} Lv${pkmn[id].level}</span>
        <span class="g-btn" data-clean="spare:${id}">Release</span></div></div>`).join("");
    const rewardText = r => r.map(([id, n]) => `${n}x ${format(id)}`).join(", ");
    el.innerHTML = `
        <div class="g-head"><span>Clean up</span><div class="g-btn" data-g="close">Close</div></div>
        <div class="g-box"><h3>Duplicates</h3>
            <div class="g-note">Every catch adds another copy, but extra copies do nothing. Recycling keeps one and pays ${rewardText(RECYCLE_REWARD)} per extra copy.</div>
            <div class="g-row"><span>${dups.length} Pokemon, ${extras} extra copies</span>${extras ? `<span class="g-btn" data-clean="dupAll">Recycle all</span>` : ""}</div>
            <div class="g-row"><span>Auto-recycle new duplicates: <b>${saved.autoRecycle ? "ON" : "OFF"}</b></span><span class="g-btn" data-clean="auto">${saved.autoRecycle ? "Turn off" : "Turn on"}</span></div></div>
        ${dupRows}
        ${dups.length > 40 ? `<div class="g-note">${dups.length - 40} more not shown. Recycle all covers them.</div>` : ""}
        <div class="g-box"><h3>Spare Pokemon</h3>
            <div class="g-note">Earlier forms that are fully replaced by their evolution (same or better level and IVs). Never includes shinies, starters, or anything on your teams or in your training party. Releasing pays ${rewardText(RELEASE_REWARD)} each and removes it from your Pokedex until you catch it again. Use <b>Evolve</b> first so no progress is left behind.</div>
            <div class="g-row"><span>${spares.length} spare</span><span>${spares.length ? `<span class="g-btn" data-clean="spareAll">Release all</span> ` : ""}<span class="g-btn" data-clean="backup">Backup save</span></span></div></div>
        ${spareRows}
        ${spares.length > 60 ? `<div class="g-note">${spares.length - 60} more not shown. Release all covers them.</div>` : ""}`;
}

function openCleanupPanel() {
    const o = ensureGoalsOverlay();
    renderCleanupPanel();
    o.style.display = "flex";
}

function addCleanupMenuEntry() {
    if (document.getElementById("menu-item-cleanup")) return;
    const anchor = document.getElementById("menu-item-fullscreen");
    if (!anchor || !anchor.parentNode) return;
    const entry = document.createElement("div");
    entry.className = "menu-item";
    entry.id = "menu-item-cleanup";
    entry.innerHTML = `<img src="img/items/heartScale.png"><span>Clean up</span>`;
    entry.addEventListener("click", openCleanupPanel);
    anchor.parentNode.insertBefore(entry, anchor);
}


/* =====================================================================
   8) CHEATS: AFK GRINDING
   Drives the game's own Auto-Refight loop (rejoinArea) and training
   system. Rewards come from the real battles. Hooks in explore.js:
   afkExpMult / afkRewardMult / afkTicketCost (all 1/1/1 unless a session
   is running). The game has no EVs and no money, see notes in the panel.
   ===================================================================== */

const AFK_DEFAULTS = {
    mode: "grind", durationMin: 0, maxBattles: 0, targetLevel: 0, levelMode: "any",
    stopShiny: true, stopSpecies: "", maxDefeats: 3,
    ivPokemon: "", ivTier: "iv1", ivTarget: 36,
    speedOn: true, speed: 2,
    expOn: false, expMult: 2, rewardOn: false, rewardMult: 2, freeTickets: true,
};
let afkRun = null;       // current / last session (not saved)
let afkPanelOpen = false;

function afkData() {
    saved.afk ??= { cfg: {}, history: [] };
    for (const k in AFK_DEFAULTS) if (saved.afk.cfg[k] === undefined) saved.afk.cfg[k] = AFK_DEFAULTS[k];
    if (!Array.isArray(saved.afk.history)) saved.afk.history = [];
    return saved.afk;
}
function afkCfg() { return afkData().cfg }
function afkActive() { return !!(afkRun && afkRun.state === "running") }

// ---- hooks called from explore.js ----
function afkExpMult() { return afkActive() && afkCfg().expOn ? Math.max(0, Number(afkCfg().expMult) || 1) : 1 }
function afkRewardMult() { return afkActive() && afkCfg().rewardOn ? Math.max(1, Math.floor(Number(afkCfg().rewardMult) || 1)) : 1 }
function afkTicketCost() { return afkActive() && afkCfg().freeTickets ? 0 : 1 }

// ---- helpers ----
function afkTotalExp(id) { return (pkmn[id].level - 1) * 100 + (pkmn[id].exp || 0) }
function afkIvSum(id) { return IV_KEYS.reduce((a, k) => a + ((pkmn[id].ivs && pkmn[id].ivs[k]) || 0), 0) }
function afkTeamIds() {
    const ids = [];
    try { for (const sl in team) if (team[sl] && team[sl].pkmn && !ids.includes(team[sl].pkmn.id)) ids.push(team[sl].pkmn.id) } catch (e) { }
    return ids;
}
function afkItemSnapshot() {
    const o = {};
    for (const k in item) o[k] = item[k].got || 0;
    return o;
}
function afkFmtTime(ms) {
    const t = Math.floor(ms / 1000), h = Math.floor(t / 3600), m = Math.floor(t % 3600 / 60), sec = t % 60;
    return (h ? h + ":" + String(m).padStart(2, "0") : m) + ":" + String(sec).padStart(2, "0");
}
function afkRewardsGained(limit = 8) {
    if (!afkRun) return [];
    const out = [];
    for (const k in item) {
        const d = (item[k].got || 0) - (afkRun.itemSnap[k] || 0);
        if (d > 0) out.push([k, d]);
    }
    return out.sort((a, b) => b[1] - a[1]).slice(0, limit);
}

// ---- session control ----
function afkStart() {
    if (afkActive()) return "Already running.";
    if (saved.firstTimePlaying) return "Pick your starter and set a team first.";
    afkReadConfig();
    const c = afkCfg();
    let ivId = null;
    if (c.mode === "iv") {
        ivId = adminResolve(pkmn, c.ivPokemon);
        if (!ivId || !(pkmn[ivId].caught > 0)) return "Pick one of your caught Pokemon for IV training.";
    } else {
        if (saved.currentArea === undefined && !(saved.lastAreaJoined && areas[saved.lastAreaJoined])) return "Start one battle normally first (pick an area and a team), then press Start to repeat it.";
        if (!afkTeamIds().length && saved.currentArea !== undefined) return "Your team is empty.";
    }
    const ids = c.mode === "iv" ? [ivId] : afkTeamIds();
    afkRun = {
        state: "running", mode: c.mode, startedAt: Date.now(), lastTick: Date.now(), activeMs: 0,
        runs: 0, defeats: 0, consecDefeats: 0, startKills: extrasData().stats.kills,
        expBase: {}, expGained: 0, caught: 0, newSpecies: [], shinies: [],
        caughtSnap: {}, shinySnap: {}, caughtAtStart: {}, itemSnap: afkItemSnapshot(),
        prevSpeed: saved.gameSpeed || 1, idleTicks: 0, failedRestarts: 0, reason: "",
        ivId, ivStart: ivId ? afkIvSum(ivId) : 0,
    };
    for (const id of ids) afkRun.expBase[id] = afkTotalExp(id);
    for (const id in pkmn) {
        afkRun.caughtSnap[id] = pkmn[id].caught || 0;
        afkRun.caughtAtStart[id] = pkmn[id].caught || 0;
        afkRun.shinySnap[id] = !!pkmn[id].shiny;
    }
    if (c.speedOn) setGameSpeed(c.speed);
    saved.autoRefight = true;
    const err = afkKickStart();
    if (err) { afkRun = null; if (c.speedOn) setGameSpeed(1); saved.autoRefight = false; return err }
    toast("AFK grinding started.");
    afkRender();
    return null;
}

// enters a battle if none is running (reuses the game's own functions)
function afkKickStart() {
    const c = afkCfg();
    if (saved.currentArea !== undefined) return null;
    if (afkRun.mode === "iv") return afkStartIvTraining();
    const last = saved.lastAreaJoined;
    if (!last || !areas[last]) return "Nothing to repeat. Start one battle first.";
    const rj = document.getElementById("area-rejoin");
    if (rj && rj.style.display === "none") return "The game does not allow this area to be repeated (one-time fight or locked).";
    afkSeconds = 0;
    saved.autoRefight = true;
    rejoinArea();
    return null;
}

function afkStartIvTraining() {
    const c = afkCfg();
    const id = afkRun.ivId, t = training[c.ivTier];
    if (!t) return "Unknown training type.";
    if (t.condition && t.condition(id) != true) return `${format(id)} cannot do ${t.name} right now.`;
    saved.trainingPokemon = id;
    saved.trainingExtra = [];
    saved.trainingAssign = {};
    try { setTrainingMenu() } catch (e) { }
    const mod = [...document.querySelectorAll("#training-list .training-module")].find(d => d.dataset.training === c.ivTier);
    if (!mod) return "Training module not found.";
    mod.click();
    return null;
}

function afkPause() {
    if (!afkRun || afkRun.state !== "running") return;
    afkRun.state = "paused";
    saved.autoRefight = false;
    if (afkCfg().speedOn) setGameSpeed(afkRun.prevSpeed);
    toast("AFK paused. The current run will finish, then it stops.");
    afkRender();
}

function afkResume() {
    if (!afkRun || afkRun.state !== "paused") return;
    afkRun.state = "running";
    afkRun.lastTick = Date.now();
    afkRun.prevSpeed = saved.gameSpeed || 1;
    if (afkCfg().speedOn) setGameSpeed(afkCfg().speed);
    saved.autoRefight = true;
    const err = afkKickStart();
    if (err) { afkStop(err); return }
    toast("AFK resumed.");
    afkRender();
}

function afkStop(reason) {
    if (!afkRun || afkRun.state === "stopped") return;
    const r = afkRun;
    afkCollect(r);
    const wasRunning = r.state === "running";
    r.state = "stopped";
    r.reason = reason || "Stopped by you.";
    saved.autoRefight = false;
    if (afkCfg().speedOn && wasRunning) setGameSpeed(r.prevSpeed);
    const kills = extrasData().stats.kills - r.startKills;
    afkData().history.unshift({
        when: new Date().toISOString(), mode: r.mode, ms: r.activeMs, battles: kills, runs: r.runs, defeats: r.defeats,
        exp: Math.round(r.expGained), caught: r.caught, newSpecies: r.newSpecies.length, shinies: r.shinies.length,
        ivGain: r.ivId ? afkIvSum(r.ivId) - r.ivStart : 0, reason: r.reason,
    });
    afkData().history.length = Math.min(afkData().history.length, 15);
    toast(`AFK stopped: ${r.reason}`, 6000);
    try { saveGame() } catch (e) { }
    afkRender();
}

// a run (one trip through leaveCombat) ended; state is still intact here
function afkOnRunEnd() {
    if (!afkRun || afkRun.state !== "running") return;
    const r = afkRun;
    r.runs++;
    let alive = false;
    for (const sl in team) if (team[sl] && team[sl].pkmn && pkmn[team[sl].pkmn.id].playerHp > 0) alive = true;
    if (!alive) { r.defeats++; r.consecDefeats++ } else r.consecDefeats = 0;
    // exact targets: do not let the game start another run if a stop condition is already met
    if (afkStopReason(r)) saved.autoRefight = false;
}

// called after every defeated enemy, so limits are exact even at high speed
function afkQuickCheck() {
    const r = afkRun;
    if (!r || r.state !== "running") return;
    const reason = afkStopReason(r);
    if (reason) afkStop(reason);
}

function afkCollect(r) {
    for (const id of (r.mode === "iv" ? [r.ivId] : afkTeamIds())) if (r.expBase[id] === undefined) r.expBase[id] = afkTotalExp(id);
    let exp = 0;
    for (const id in r.expBase) exp += Math.max(0, afkTotalExp(id) - r.expBase[id]);
    r.expGained = exp;
    for (const id in pkmn) {
        const p = pkmn[id], c = p.caught || 0;
        if (c > r.caughtSnap[id]) {
            r.caught += c - r.caughtSnap[id];
            if (r.caughtSnap[id] === 0 && !r.newSpecies.includes(id)) r.newSpecies.push(id);
            r.caughtSnap[id] = c;
        }
        if (p.shiny && !r.shinySnap[id] && c > 0) { r.shinies.push(id); r.shinySnap[id] = true }
    }
}

function afkStopReason(r) {
    const c = afkCfg();
    if (c.durationMin > 0 && r.activeMs >= c.durationMin * 60000) return "Time limit reached.";
    const kills = extrasData().stats.kills - r.startKills;
    if (c.maxBattles > 0 && kills >= c.maxBattles) return `Battle limit reached (${kills}).`;
    if (c.maxDefeats > 0 && r.consecDefeats >= c.maxDefeats) return `Your team needs attention: lost ${r.consecDefeats} runs in a row.`;
    if (c.targetLevel > 0) {
        const ids = r.mode === "iv" ? [r.ivId] : afkTeamIds();
        if (ids.length) {
            const hit = ids.map(id => pkmn[id].level >= c.targetLevel);
            if (c.levelMode === "all" ? hit.every(Boolean) : hit.some(Boolean)) return `Target level ${c.targetLevel} reached.`;
        }
    }
    if (c.stopShiny && r.shinies.length) return `Shiny obtained: ${format(r.shinies[0])}!`;
    const sp = adminResolve(pkmn, c.stopSpecies);
    if (sp && (pkmn[sp].caught || 0) > r.caughtAtStart[sp]) return `Obtained ${format(sp)}!`;
    if (r.mode === "iv") {
        if (afkIvSum(r.ivId) >= c.ivTarget) return `IV target reached (${afkIvSum(r.ivId)}).`;
        const t = training[c.ivTier];
        if (t && t.condition && t.condition(r.ivId) != true && saved.currentArea === undefined) return `${format(r.ivId)} cannot gain more from ${t.name}.`;
    }
    return null;
}

function afkKeepAlive(r) {
    if (saved.currentArea !== undefined) { r.idleTicks = 0; r.failedRestarts = 0; if (!saved.autoRefight) saved.autoRefight = true; return }
    r.idleTicks++;
    if (r.idleTicks < 4) return; // give the game's own Auto-Refight time to re-enter
    r.idleTicks = 0;
    if (++r.failedRestarts > 5) { afkStop("Could not re-enter battle."); return }
    const err = afkKickStart();
    if (err) afkStop(err);
}

function afkTick() {
    const r = afkRun;
    if (!r) return;
    const now = Date.now();
    if (r.state === "running") r.activeMs += now - r.lastTick;
    r.lastTick = now;
    if (r.state !== "running") { afkLive(); return }
    afkCollect(r);
    const reason = afkStopReason(r);
    if (reason) { afkStop(reason); return }
    afkKeepAlive(r);
    afkLive();
}

// ---- panel ----
function afkReadConfig() {
    const c = afkCfg();
    const root = document.getElementById("afk-settings");
    if (!root) return;
    for (const el of root.querySelectorAll("[data-cfg]")) {
        const k = el.dataset.cfg;
        if (el.type === "checkbox") c[k] = el.checked;
        else if (el.type === "number") { const n = Number(el.value); c[k] = isFinite(n) && n >= 0 ? n : AFK_DEFAULTS[k] }
        else c[k] = el.value;
    }
}

function afkAction(cmd) {
    let err = null;
    if (cmd === "start") err = afkStart();
    else if (cmd === "pause") afkPause();
    else if (cmd === "resume") afkResume();
    else if (cmd === "stop") afkStop("Stopped by you.");
    else if (cmd === "clearHistory") { afkData().history = []; }
    if (err) toast(err, 6000);
    afkRender();
}

function afkRender() {
    if (!afkPanelOpen) return;
    const el = document.getElementById("goals-panel");
    if (!el) return;
    const c = afkCfg();
    const sel = (k, opts) => `<select data-cfg="${k}">${opts.map(([v, l]) => `<option value="${v}" ${String(c[k]) === String(v) ? "selected" : ""}>${l}</option>`).join("")}</select>`;
    const num = (k, w) => `<input type="number" min="0" data-cfg="${k}" value="${c[k]}" ${w ? `style="width:${w}"` : ""}>`;
    const chk = k => `<input type="checkbox" data-cfg="${k}" ${c[k] ? "checked" : ""}>`;
    const hist = afkData().history.slice(0, 8).map(h => `<div class="g-row"><span>${new Date(h.when).toLocaleString()} (${h.mode === "iv" ? "IV" : "grind"})</span><span>${afkFmtTime(h.ms)}</span></div>
        <div class="g-note">${h.battles} battles, ${h.exp} EXP, ${h.caught} caught${h.shinies ? ", " + h.shinies + " shiny" : ""}${h.ivGain ? ", +" + h.ivGain + " IV" : ""}. ${h.reason}</div>`).join("") || `<div class="g-note">No sessions yet.</div>`;
    const running = afkActive(), paused = afkRun && afkRun.state === "paused";
    el.innerHTML = `
    <div class="g-head"><span>Cheats: AFK Grinding</span><div class="g-btn" data-g="close">Close</div></div>
    <div class="g-box"><div class="g-row">
        <span class="g-btn go ${running || paused ? "off" : ""}" data-afk="start">Start</span>
        <span class="g-btn ${running ? "" : paused ? "" : "off"}" data-afk="${paused ? "resume" : "pause"}">${paused ? "Resume" : "Pause"}</span>
        <span class="g-btn danger ${running || paused ? "" : "off"}" data-afk="stop">Stop</span></div>
        <div id="afk-live"></div></div>
    <div id="afk-settings">
    <div class="g-box"><h3>What to grind</h3>
        <div class="g-row"><span>Mode</span>${sel("mode", [["grind", "Repeat my current / last battle"], ["iv", "IV training (the game has no EVs)"]])}</div>
        <div class="g-note">Repeat mode needs one normal battle started first (pick an area and your team). It then repeats that exact battle using the game's Auto-Refight. Fights the game does not allow to repeat (one-time trainer rewards) are refused, so rewards are never duplicated.</div>
        <div class="g-row"><span>IV Pokemon</span><input data-cfg="ivPokemon" list="admin-pkmn-list" value="${c.ivPokemon}" placeholder="e.g. greninja" style="width:9rem"></div>
        <div class="g-row"><span>IV training</span>${sel("ivTier", [["iv1", "IV Training I"], ["iv2", "IV Training II"], ["iv3", "IV Training III"]])}<span>Stop at IV total</span>${num("ivTarget")}</div></div>
    <div class="g-box"><h3>Stop automatically when</h3>
        <div class="g-row"><span>Minutes passed (0 = never)</span>${num("durationMin")}</div>
        <div class="g-row"><span>Enemies defeated (0 = never)</span>${num("maxBattles")}</div>
        <div class="g-row"><span>Team level reaches (0 = never)</span>${num("targetLevel")}${sel("levelMode", [["any", "any member"], ["all", "all members"]])}</div>
        <div class="g-row"><span>Lost runs in a row (team needs attention)</span>${num("maxDefeats")}</div>
        <div class="g-row"><span>A shiny is obtained</span>${chk("stopShiny")}</div>
        <div class="g-row"><span>This Pokemon is obtained</span><input data-cfg="stopSpecies" list="admin-pkmn-list" value="${c.stopSpecies}" placeholder="optional" style="width:9rem"></div></div>
    <div class="g-box"><h3>Speed and rewards (each one optional)</h3>
        <div class="g-row"><span>Use battle speed</span>${chk("speedOn")}${sel("speed", [[1, "1x"], [2, "2x"], [3, "3x"], [5, "5x"], [10, "10x"], [20, "20x"]])}</div>
        <div class="g-row"><span>EXP multiplier</span>${chk("expOn")}${num("expMult")}</div>
        <div class="g-row"><span>Item reward multiplier</span>${chk("rewardOn")}${num("rewardMult")}</div>
        <div class="g-row"><span>Free Auto-Refight tickets</span>${chk("freeTickets")}</div>
        <div class="g-note">Multipliers only apply while a session is running. The game has no money, its currencies are items, so the reward multiplier covers them. Keep this tab visible for the fastest speeds: browsers slow background tabs.</div></div>
    </div>
    <div class="g-box"><h3>Session history</h3>${hist}${afkData().history.length ? `<div class="g-btn" data-afk="clearHistory">Clear history</div>` : ""}</div>`;
    afkLive();
}

function afkLive() {
    const el = document.getElementById("afk-live");
    if (!el) return;
    const r = afkRun;
    if (!r) { el.innerHTML = `<div class="g-note">Idle. Status: not running.</div>`; return }
    const c = afkCfg();
    const kills = extrasData().stats.kills - r.startKills;
    const status = r.state === "running" ? "Running" : r.state === "paused" ? "Paused" : "Stopped";
    let activity = "Waiting for the next battle";
    if (saved.currentArea !== undefined) {
        activity = saved.currentArea === areas.training.id ? `Training (${training[areas.training.currentTraining] ? training[areas.training.currentTraining].name : "?"})` : `Fighting in ${format(saved.currentArea)}`;
    }
    const ids = r.mode === "iv" ? [r.ivId] : afkTeamIds();
    const mons = ids.map(id => {
        const p = pkmn[id], pct = p.level >= 100 ? 100 : Math.min(100, p.exp || 0);
        return `<div class="g-row"><span>${format(id)} Lv${p.level}</span><span>${p.level >= 100 ? "max" : Math.floor(pct) + "%"}</span></div><div class="g-bar thin"><i style="width:${pct}%"></i></div>`;
    }).join("");
    const rewards = afkRewardsGained().map(([id, n]) => `${n}x ${format(id)}`).join(", ") || "none yet";
    const mults = [afkRun.state === "running" && c.expOn ? `EXP x${c.expMult}` : "", c.rewardOn ? `rewards x${c.rewardMult}` : "", c.freeTickets ? "free tickets" : "", c.speedOn ? `${c.speed}x speed` : ""].filter(Boolean).join(", ");
    el.innerHTML = `
        <div class="g-row"><span><b>${status}</b>: ${activity}</span><span>${afkFmtTime(r.activeMs)}</span></div>
        ${r.state === "stopped" && r.reason ? `<div class="g-note">${r.reason}</div>` : ""}
        <div class="g-grid">
            <span>Enemies defeated: <b>${kills}</b></span><span>Runs finished: <b>${r.runs}</b></span>
            <span>Runs lost: <b>${r.defeats}</b></span><span>EXP earned: <b>${Math.round(r.expGained)}</b></span>
            <span>Pokemon caught: <b>${r.caught}</b></span><span>New species: <b>${r.newSpecies.length}</b></span>
            <span>Shinies: <b>${r.shinies.length}</b></span><span>${r.mode === "iv" ? `IV total: <b>${afkIvSum(r.ivId)}</b> (+${afkIvSum(r.ivId) - r.ivStart})` : `Active: <b>${ids.length}</b> Pokemon`}</span>
        </div>
        ${mons}
        <div class="g-note">Rewards so far: ${rewards}</div>
        ${mults ? `<div class="g-note">Active: ${mults}</div>` : ""}`;
}

function openAfkPanel() {
    const o = ensureGoalsOverlay();
    afkPanelOpen = true;
    afkRender();
    o.style.display = "flex";
}

// the shared overlay is used by several panels: stop live-rendering when it closes
(function () {
    const orig = ensureGoalsOverlay;
    window.ensureGoalsOverlay = function () {
        const first = !document.getElementById("goals-overlay");
        const o = orig();
        if (first) o.addEventListener("click", e => {
            if (e.target === o || (e.target.dataset && e.target.dataset.g === "close")) afkPanelOpen = false;
        });
        return o;
    };
})();
["openGoalsPanel", "openEvolvePanel", "openCleanupPanel"].forEach(n => {
    const f = window[n];
    window[n] = function () { afkPanelOpen = false; return f.apply(this, arguments) };
});

function addCheatsMenuEntry() {
    if (document.getElementById("menu-item-cheats") || !adminUnlocked()) return;
    const anchor = document.getElementById("menu-item-fullscreen");
    if (!anchor || !anchor.parentNode) return;
    const entry = document.createElement("div");
    entry.className = "menu-item";
    entry.id = "menu-item-cheats";
    entry.innerHTML = `<img src="img/items/timeCandy.png"><span>Cheats</span>`;
    entry.addEventListener("click", openAfkPanel);
    anchor.parentNode.insertBefore(entry, anchor);
}

/* =====================================================================
   Start-up (runs after the game's own load handler, so the save is loaded)
   ===================================================================== */
window.addEventListener("load", function () {
    if (!saved.gameSpeed) saved.gameSpeed = 1;
    if (!Array.isArray(saved.trainingExtra)) saved.trainingExtra = [];
    if (!saved.trainingAssign) saved.trainingAssign = {};

    createSpeedButton();
    createStreakBadge();
    renderTrainingParty();
    extrasData();
    addGoalsMenuEntry();
    addEvolveMenuEntry();
    addCleanupMenuEntry();
    addCheatsMenuEntry();
    afkData();
    setInterval(afkTick, 1000);
    if (saved.secondStarterPending && !saved.secondStarterDone) setTimeout(showSecondStarterPicker, 1500);
    setTimeout(tickProgress, 2500);
    setInterval(tickProgress, 5000);

    if (adminUnlocked()) addAdminMenuEntry();

    if (location.hash === "#admin") {
        try { history.replaceState(null, "", location.pathname + location.search) } catch (e) { }
        tryUnlockAdmin();
    }
});
