/* ShurikenDex online client adapter. All mutations go through the authenticated Edge Function. */
(function () {
  "use strict";

  var SUPABASE_URL = "https://nkrivafzcvsvwobniqow.supabase.co";
  var SUPABASE_PUBLISHABLE_KEY = "sb_publishable_ed5vXYsTd5mlghpjg1_jMA_7okxd5nZ";
  var FUNCTION_NAME = "multiplayer";
  var client = null;
  var currentUser = null;
  var remoteTeams = [];
  var busy = false;
  var panelWasOpen = false;

  function byId(id) { return document.getElementById(id); }

  function setStatus(message, kind) {
    var status = byId("online-status");
    if (!status) return;
    status.textContent = message;
    status.dataset.kind = kind || "info";
  }

  function safeText(value, fallback, maxLength) {
    if (typeof value !== "string") return fallback;
    var cleaned = value.trim().slice(0, maxLength || 120);
    return cleaned || fallback;
  }

  function setBusy(value) {
    busy = value;
    ["online-login-button", "online-logout-button", "online-refresh-button", "online-publish-button"].forEach(function (id) {
      var button = byId(id);
      if (button) button.disabled = value || (id === "online-logout-button" && !currentUser);
    });
  }

  function showSession() {
    var signedIn = !!currentUser;
    byId("online-authenticated").hidden = !signedIn;
    byId("online-unauthenticated").hidden = signedIn;
    byId("online-user-email").textContent = signedIn ? safeText(currentUser.email, "Signed in", 254) : "";
    byId("online-logout-button").disabled = !signedIn || busy;
    byId("online-publish-button").disabled = !signedIn || busy;
    byId("online-refresh-button").disabled = busy;
  }

  function setListMessage(targetId, message) {
    var target = byId(targetId);
    target.replaceChildren();
    var item = document.createElement("p");
    item.className = "online-empty";
    item.textContent = message;
    target.appendChild(item);
  }

  function listContainer(targetId) {
    var target = byId(targetId);
    target.replaceChildren();
    return target;
  }

  function entryCard(title, detail) {
    var card = document.createElement("div");
    card.className = "online-card";
    var heading = document.createElement("strong");
    heading.textContent = title;
    card.appendChild(heading);
    if (detail) {
      var description = document.createElement("p");
      description.textContent = detail;
      card.appendChild(description);
    }
    return card;
  }

  function callFunction(action, payload, requiresLogin) {
    if (!client) return Promise.reject(new Error("Supabase client library is unavailable."));
    if (!navigator.onLine) return Promise.reject(new Error("You are offline. Online actions are paused."));
    if (requiresLogin && !currentUser) return Promise.reject(new Error("Sign in to use this online feature."));
    return client.functions.invoke(FUNCTION_NAME, {
      body: Object.assign({ action: action }, payload || {})
    }).then(function (result) {
      if (result.error) throw result.error;
      var data = result.data;
      if (data && data.error) throw new Error(safeText(data.error, "The server rejected the request.", 300));
      return data || {};
    });
  }

  function getArray(response, keys) {
    if (Array.isArray(response)) return response;
    for (var i = 0; i < keys.length; i += 1) {
      if (response && Array.isArray(response[keys[i]])) return response[keys[i]];
    }
    return [];
  }

  function renderPlayers(data) {
    var players = getArray(data, ["players", "results", "data"]);
    var root = listContainer("online-players");
    if (!players.length) {
      setListMessage("online-players", "No public players are available right now.");
      return;
    }
    players.forEach(function (player) {
      if (!player || typeof player !== "object") return;
      var id = typeof player.id === "string" ? player.id : (typeof player.player_id === "string" ? player.player_id : "");
      var title = safeText(player.display_name, safeText(player.handle, "Player", 60), 60);
      var detail = player.handle && player.display_name ? "@" + safeText(player.handle, "", 40) : "";
      var card = entryCard(title, detail);
      if (id && currentUser && id !== currentUser.id) {
        var challengeButton = document.createElement("button");
        challengeButton.type = "button";
        challengeButton.className = "online-action";
        challengeButton.textContent = "Challenge";
        challengeButton.addEventListener("click", function () { createChallenge(id, title, challengeButton); });
        card.appendChild(challengeButton);
      }
      root.appendChild(card);
    });
    if (!root.children.length) setListMessage("online-players", "No public players are available right now.");
  }

  function renderChallengeGroup(targetId, entries, direction) {
    var root = listContainer(targetId);
    if (!entries.length) {
      setListMessage(targetId, "No " + direction + " challenges.");
      return;
    }
    entries.forEach(function (challenge) {
      if (!challenge || typeof challenge !== "object") return;
      var id = typeof challenge.id === "string" ? challenge.id : (typeof challenge.challenge_id === "string" ? challenge.challenge_id : "");
      var playerName = direction === "incoming"
        ? safeText(challenge.sender_display_name, safeText(challenge.sender_handle, "Player", 60), 60)
        : safeText(challenge.recipient_display_name, safeText(challenge.recipient_handle, "Player", 60), 60);
      var state = safeText(challenge.status, "pending", 30);
      var card = entryCard(playerName, "Status: " + state);
      if (direction === "incoming" && id && state.toLowerCase() === "pending") {
        ["Accept", "Decline"].forEach(function (label) {
          var button = document.createElement("button");
          button.type = "button";
          button.className = "online-action";
          button.textContent = label;
          button.addEventListener("click", function () { respondToChallenge(id, label.toLowerCase(), button); });
          card.appendChild(button);
        });
      }
      root.appendChild(card);
    });
    if (!root.children.length) setListMessage(targetId, "No " + direction + " challenges.");
  }

  function refreshOnline() {
    if (!navigator.onLine) {
      setStatus("Offline — online features are unavailable. Your local game and gameData save are unchanged.", "warning");
      setListMessage("online-players", "Connect to the internet to browse public players.");
      setListMessage("online-inbox", "Connect to the internet to load challenges.");
      setListMessage("online-outbox", "Connect to the internet to load challenges.");
      return;
    }
    if (!client) {
      setStatus("Supabase client did not load. Check your connection or content blocker.", "error");
      return;
    }
    setStatus(currentUser ? "Loading players and challenges…" : "Loading public players…", "loading");
    callFunction("list_players", { limit: 50 }, false).then(renderPlayers).catch(function (error) {
      setListMessage("online-players", "Could not load public players.");
      setStatus("Player directory unavailable: " + safeText(error.message, "request failed", 180), "error");
    });
    if (!currentUser) {
      setListMessage("online-inbox", "Sign in to view your inbox.");
      setListMessage("online-outbox", "Sign in to view sent challenges.");
      if (navigator.onLine) setStatus("Signed out — public player directory can be browsed; sign in to challenge players.", "info");
      return;
    }
    callFunction("list_teams", {}, true).then(function (data) {
      remoteTeams = getArray(data, ["teams"]);
      return callFunction("list_challenges", { limit: 50 }, true);
    }).then(function (data) {
      var challenges = getArray(data, ["challenges"]);
      renderChallengeGroup("online-inbox", challenges.filter(function (item) { return item.opponent_id === currentUser.id; }), "incoming");
      renderChallengeGroup("online-outbox", challenges.filter(function (item) { return item.challenger_id === currentUser.id; }), "outgoing");
      setStatus("Online as " + safeText(currentUser.email, "player", 254), "success");
    }).catch(function (error) {
      setListMessage("online-inbox", "Could not load your challenge inbox.");
      setListMessage("online-outbox", "Could not load your sent challenges.");
      setStatus("Challenge list unavailable: " + safeText(error.message, "request failed", 180), "error");
    });
  }

  function createChallenge(playerId, playerName, button) {
    if (busy) return;
    var teamId = selectedRemoteTeamId();
    if (!teamId) { setStatus("Publish the selected team first, then challenge players.", "warning"); return; }
    button.disabled = true;
    setStatus("Sending challenge to " + playerName + "…", "loading");
    callFunction("challenge", { opponent_id: playerId, team_id: teamId }, true).then(function () {
      setStatus("Challenge sent to " + playerName + ".", "success");
      return refreshOnline();
    }).catch(function (error) {
      setStatus("Could not send challenge: " + safeText(error.message, "request failed", 180), "error");
      button.disabled = false;
    });
  }

  function respondToChallenge(challengeId, decision, button) {
    if (busy) return;
    var payload = { challenge_id: challengeId, decision: decision };
    if (decision === "accept") {
      var teamId = selectedRemoteTeamId();
      if (!teamId) { setStatus("Publish a team before accepting a challenge.", "warning"); return; }
      payload.team_id = teamId;
    }
    button.disabled = true;
    setStatus("Updating challenge…", "loading");
    callFunction("respond_challenge", payload, true).then(function () {
      setStatus(decision === "accept" ? "Challenge accepted." : "Challenge declined.", "success");
      refreshOnline();
    }).catch(function (error) {
      setStatus("Could not update challenge: " + safeText(error.message, "request failed", 180), "error");
      button.disabled = false;
    });
  }

  function makeTeamSnapshot() {
    var teamKey = saved && saved.currentPreviewTeam;
    var allTeams = saved && saved.previewTeams;
    var selected = allTeams && teamKey && allTeams[teamKey];
    if (!selected) throw new Error("Select a preview team before publishing.");
    var slots = [];
    for (var i = 1; i <= 6; i += 1) {
      var slot = selected["slot" + i] || {};
      var pokemon = slot.pkmn;
      var pokemonId = typeof pokemon === "string" ? pokemon : (pokemon && typeof pokemon.id === "string" ? pokemon.id : null);
      var itemId = typeof slot.item === "string" ? slot.item : (slot.item && typeof slot.item.id === "string" ? slot.item.id : null);
      slots.push({ slot: i, pokemonId: pokemonId, heldItemId: itemId });
    }
    var teamName = safeText(selected.name, "Team " + String(teamKey).replace("preview", ""), 40);
    return {
      schemaVersion: 1,
      game: "ShurikenDex",
      name: teamName,
      slots: slots
    };
  }

  function selectedRemoteTeamId() {
    var slot = Number(String(saved && saved.currentPreviewTeam || "").replace("preview", ""));
    var match = remoteTeams.find(function (team) { return team && team.slot === slot && typeof team.id === "string"; });
    return match ? match.id : null;
  }

  function publishTeam() {
    if (busy) return;
    var snapshot;
    try { snapshot = makeTeamSnapshot(); }
    catch (error) { setStatus(error.message, "error"); return; }
    setBusy(true);
    setStatus("Publishing selected preview team…", "loading");
    var slot = Number(String(saved.currentPreviewTeam).replace("preview", ""));
    var existingTeam = remoteTeams.find(function (team) { return team && team.slot === slot; });
    var teamInput = { slot: slot, name: snapshot.name, format: "shurikendex-v1", visibility: "private", team_data: snapshot };
    if (existingTeam && Number.isSafeInteger(existingTeam.revision)) teamInput.expected_revision = existingTeam.revision;
    callFunction("publish_team", { team: teamInput }, true).then(function (data) {
      var version = data.team && data.team.revision !== undefined ? String(data.team.revision) : "saved";
      setStatus("Team snapshot published (revision " + safeText(version, "saved", 32) + ").", "success");
      return callFunction("list_teams", {}, true).then(function (teams) { remoteTeams = getArray(teams, ["teams"]); });
    }).catch(function (error) {
      setStatus("Team was not published: " + safeText(error.message, "request failed", 180), "error");
    }).finally(function () {
      setBusy(false);
      showSession();
    });
  }

  function openPanel() {
    var panel = byId("online-panel");
    panel.hidden = false;
    panelWasOpen = true;
    document.body.classList.add("online-panel-open");
    byId("online-email").focus();
    showSession();
    refreshOnline();
  }

  function closePanel() {
    byId("online-panel").hidden = true;
    panelWasOpen = false;
    document.body.classList.remove("online-panel-open");
    byId("online-open-button").focus();
  }

  window.openOnlinePanel = openPanel;
  window.closeOnlinePanel = closePanel;

  byId("online-close-button").addEventListener("click", closePanel);
  byId("online-refresh-button").addEventListener("click", refreshOnline);
  byId("online-publish-button").addEventListener("click", publishTeam);
  byId("online-login-form").addEventListener("submit", function (event) {
    event.preventDefault();
    if (!client || !navigator.onLine) {
      setStatus("Sign-in requires an internet connection and the Supabase client library.", "error");
      return;
    }
    var email = byId("online-email").value.trim();
    if (!email) { setStatus("Enter your email address to receive a sign-in link.", "error"); return; }
    setBusy(true);
    setStatus("Sending a secure sign-in link…", "loading");
    client.auth.signInWithOtp({
      email: email,
      options: { emailRedirectTo: window.location.origin + window.location.pathname + window.location.search }
    }).then(function (result) {
      if (result.error) throw result.error;
      setStatus("Check your email for a sign-in link. Return here after opening it.", "success");
    }).catch(function (error) {
      setStatus("Could not start sign-in: " + safeText(error.message, "request failed", 180), "error");
    }).finally(function () {
      setBusy(false);
      showSession();
    });
  });
  byId("online-logout-button").addEventListener("click", function () {
    if (!client || busy) return;
    setBusy(true);
    client.auth.signOut().then(function (result) {
      if (result.error) throw result.error;
      setStatus("Signed out. Your offline save was not changed.", "info");
    }).catch(function (error) {
      setStatus("Could not sign out: " + safeText(error.message, "request failed", 180), "error");
    }).finally(function () { setBusy(false); showSession(); });
  });
  byId("online-panel").addEventListener("keydown", function (event) {
    if (event.key === "Escape") closePanel();
    if (event.key === "Tab") {
      var focusable = Array.prototype.slice.call(byId("online-panel").querySelectorAll("button:not(:disabled), input:not(:disabled), [href], [tabindex]:not([tabindex='-1'])"))
        .filter(function (element) { return !element.closest("[hidden]") && element.getAttribute("aria-hidden") !== "true"; });
      if (!focusable.length) return;
      var first = focusable[0];
      var last = focusable[focusable.length - 1];
      if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last.focus(); }
      else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first.focus(); }
    }
  });
  window.addEventListener("online", function () { if (panelWasOpen) refreshOnline(); });
  window.addEventListener("offline", function () { if (panelWasOpen) refreshOnline(); });

  if (window.supabase && typeof window.supabase.createClient === "function") {
    client = window.supabase.createClient(SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY, {
      auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: true }
    });
    client.auth.onAuthStateChange(function (_event, session) {
      currentUser = session && session.user ? session.user : null;
      showSession();
      if (panelWasOpen) refreshOnline();
    });
    client.auth.getSession().then(function (result) {
      if (result.error) throw result.error;
      currentUser = result.data && result.data.session ? result.data.session.user : null;
      showSession();
      if (panelWasOpen) refreshOnline();
    }).catch(function (error) {
      setStatus("Could not restore sign-in session: " + safeText(error.message, "session unavailable", 180), "error");
      showSession();
    });
  } else {
    setStatus("Supabase client library did not load. Offline play remains available.", "warning");
  }
  showSession();
})();
