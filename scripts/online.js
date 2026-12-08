/* ShurikenDex online client adapter. All mutations go through the authenticated Edge Function. */
(function () {
  "use strict";

  // Playwright may inject local Supabase settings before the app loads. Never
  // ship a service-role key here; production falls back to the public key below.
  var SUPABASE_URL = window.SHURIKENDEX_SUPABASE_URL || "https://nkrivafzcvsvwobniqow.supabase.co";
  var SUPABASE_PUBLISHABLE_KEY = window.SHURIKENDEX_SUPABASE_PUBLISHABLE_KEY || "sb_publishable_ed5vXYsTd5mlghpjg1_jMA_7okxd5nZ";
  var FUNCTION_NAME = "multiplayer";
  var client = null;
  var currentUser = null;
  var remoteTeams = [];
  var busy = false;
  var panelWasOpen = false;
  var battleActionPending = new Set();
  var battlePollTimer = null;
  var presenceTimer = null;
  var presenceSessionId = null;
  var presenceRequestPending = false;
  var presenceRequestPromise = null;
  var profileVisibility = "private";
  var profileVisibilityLoaded = false;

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
    ["online-login-button", "online-logout-button", "online-refresh-button", "online-publish-button", "online-profile-public"].forEach(function (id) {
      var button = byId(id);
      if (button) button.disabled = value || (id === "online-logout-button" && !currentUser);
    });
  }

  function showSession() {
    var signedIn = !!currentUser;
    byId("online-authenticated").hidden = !signedIn;
    byId("online-unauthenticated").hidden = signedIn;
    byId("online-user-email").textContent = signedIn ? safeText(currentUser.email, "Signed in", 254) : "";
    byId("online-profile-controls").hidden = !signedIn;
    byId("online-profile-public").checked = signedIn && profileVisibility === "public";
    byId("online-profile-public").disabled = !signedIn || busy || !profileVisibilityLoaded;
    byId("online-profile-visibility-note").textContent = profileVisibility === "public"
      ? "Your public profile appears in the directory and shares your online/last-seen status."
      : "Private profiles are omitted from the player directory and do not share last-seen status.";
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

  function functionErrorMessage(error) {
    var fallback = safeText(error && error.message, "The online request failed.", 300);
    var context = error && error.context;
    if (!context || typeof context.json !== "function") return Promise.resolve(fallback);
    var response = typeof context.clone === "function" ? context.clone() : context;
    return response.json().then(function (body) {
      return safeText(body && body.error, fallback, 300);
    }).catch(function () {
      return fallback;
    });
  }

  function callFunction(action, payload, requiresLogin) {
    if (!client) return Promise.reject(new Error("Supabase client library is unavailable."));
    if (!navigator.onLine) return Promise.reject(new Error("You are offline. Online actions are paused."));
    if (requiresLogin && !currentUser) return Promise.reject(new Error("Sign in to use this online feature."));
    return client.functions.invoke(FUNCTION_NAME, {
      body: Object.assign({ action: action }, payload || {})
    }).then(function (result) {
      if (result.error) {
        return functionErrorMessage(result.error).then(function (message) {
          throw new Error(message);
        });
      }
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

  function formatLastSeen(value, isOnline) {
    if (isOnline) return "Online now";
    if (typeof value !== "string") return "Last seen unknown";
    var timestamp = Date.parse(value);
    if (!Number.isFinite(timestamp)) return "Last seen unknown";
    var seconds = Math.max(0, Math.floor((Date.now() - timestamp) / 1000));
    if (seconds < 60) return "Last seen just now";
    if (seconds < 3600) return "Last seen " + Math.floor(seconds / 60) + " min ago";
    if (seconds < 86400) return "Last seen " + Math.floor(seconds / 3600) + " hr ago";
    if (seconds < 604800) return "Last seen " + Math.floor(seconds / 86400) + " days ago";
    return "Last seen on " + new Date(timestamp).toLocaleDateString();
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
      card.classList.add("online-player-card");
      if (id) card.dataset.playerId = id;
      var isOnline = player.online_now === true;
      var presence = document.createElement("span");
      presence.className = "online-presence";
      presence.dataset.online = String(isOnline);
      presence.setAttribute("aria-label", formatLastSeen(player.last_seen_at, isOnline));
      presence.textContent = formatLastSeen(player.last_seen_at, isOnline);
      card.appendChild(presence);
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

  function addHealthRow(root, label, hp) {
    var value = Number.isFinite(hp) ? Math.max(0, Math.min(100, Math.trunc(hp))) : 100;
    var row = document.createElement("div");
    row.className = "online-health-row";
    var name = document.createElement("span");
    name.textContent = label;
    var track = document.createElement("div");
    track.className = "online-health-track";
    track.setAttribute("role", "progressbar");
    track.setAttribute("aria-label", label + " hit points");
    track.setAttribute("aria-valuemin", "0");
    track.setAttribute("aria-valuemax", "100");
    track.setAttribute("aria-valuenow", String(value));
    var fill = document.createElement("div");
    fill.className = "online-health-fill";
    fill.dataset.low = value <= 25 ? "true" : "false";
    fill.style.width = value + "%";
    track.appendChild(fill);
    var amount = document.createElement("span");
    amount.textContent = value + " HP";
    row.append(name, track, amount);
    root.appendChild(row);
  }

  function renderBattles(data) {
    var battles = getArray(data, ["battles"]);
    var root = listContainer("online-battles");
    if (!battles.length) {
      setListMessage("online-battles", "No matches yet. Accept a challenge to open a battle room.");
      return;
    }
    battles.forEach(function (battle) {
      if (!battle || typeof battle !== "object") return;
      var isChallenger = battle.challenger_id === currentUser.id;
      var ownSide = isChallenger ? "challenger" : "opponent";
      var otherSide = isChallenger ? "opponent" : "challenger";
      var ownTeam = battle[ownSide + "_team"] || {};
      var otherTeam = battle[otherSide + "_team"] || {};
      var opponentName = safeText(otherTeam.name, "Opponent team", 40);
      var card = document.createElement("article");
      card.className = "online-card online-battle-card";
      var heading = document.createElement("strong");
      heading.textContent = "Battle room · " + opponentName;
      card.appendChild(heading);

      var state = battle.state && typeof battle.state === "object" ? battle.state : {};
      addHealthRow(card, "Your team", state[ownSide + "_hp"]);
      addHealthRow(card, opponentName, state[otherSide + "_hp"]);

      var status = safeText(battle.status, "unknown", 24);
      var turn = document.createElement("p");
      turn.className = "online-turn-status";
      if (status === "completed") {
        turn.textContent = battle.winner_id === currentUser.id ? "You won" : "Match complete";
      } else if (status === "in_progress" && battle.current_turn_player_id === currentUser.id) {
        turn.textContent = "Your turn — choose an action";
      } else if (status === "in_progress") {
        turn.textContent = "Waiting for your opponent";
      } else {
        turn.textContent = "Match status: " + status;
      }
      card.appendChild(turn);

      var meta = document.createElement("p");
      meta.className = "online-battle-meta";
      meta.textContent = "Server revision " + safeText(String(battle.revision || "—"), "—", 12) +
        " · Turn " + safeText(String(battle.turn_number || 0), "0", 12) + " · " + safeText(battle.rule_set, "minimal-v1", 24);
      card.appendChild(meta);

      if (status === "in_progress" && battle.current_turn_player_id === currentUser.id) {
        var controls = document.createElement("div");
        controls.className = "online-battle-actions";
        [
          { label: "Strike", command: "strike" },
          { label: "Brace", command: "brace" },
        ].forEach(function (choice) {
          var button = document.createElement("button");
          button.type = "button";
          button.className = "online-action";
          button.textContent = choice.label;
          button.disabled = !Number.isSafeInteger(battle.revision) || battleActionPending.has(battle.id);
          button.addEventListener("click", function () {
            submitBattleAction(battle.id, battle.revision, choice.command, button);
          });
          controls.appendChild(button);
        });
        card.appendChild(controls);
      }
      root.appendChild(card);
    });
    if (!root.children.length) setListMessage("online-battles", "No matches are available.");
  }

  function refreshBattleList() {
    if (!currentUser || !navigator.onLine) return Promise.resolve();
    return callFunction("list_battles", { limit: 20 }, true).then(renderBattles).catch(function (error) {
      setListMessage("online-battles", "Could not load battle rooms. Refresh to retry.");
      setStatus("Battle room refresh failed: " + safeText(error.message, "request failed", 180), "warning");
    });
  }

  function submitBattleAction(battleId, revision, command, button) {
    if (battleActionPending.has(battleId)) return;
    battleActionPending.add(battleId);
    button.disabled = true;
    setStatus("Sending your action to the battle server…", "loading");
    callFunction("battle_action", {
      battle_id: battleId,
      expected_revision: revision,
      command: command,
    }, true).then(function () {
      setStatus("Server accepted the action. Loading the new battle revision…", "success");
    }).catch(function (error) {
      setStatus("Action not accepted: " + safeText(error.message, "request failed", 180) + ". Refreshing room state.", "warning");
    }).finally(function () {
      battleActionPending.delete(battleId);
      refreshBattleList();
    });
  }

  function refreshPlayerDirectory() {
    if (!navigator.onLine || !client) return Promise.resolve();
    return callFunction("list_players", { limit: 50 }, false).then(renderPlayers).catch(function (error) {
      setListMessage("online-players", "Could not load public players.");
      setStatus("Player directory unavailable: " + safeText(error.message, "request failed", 180), "error");
    });
  }

  function refreshOnline() {
    if (!navigator.onLine) {
      setStatus("Offline — online features are unavailable. Your local game and gameData save are unchanged.", "warning");
      setListMessage("online-players", "Connect to the internet to browse public players.");
      setListMessage("online-inbox", "Connect to the internet to load challenges.");
      setListMessage("online-outbox", "Connect to the internet to load challenges.");
      setListMessage("online-battles", "Connect to the internet to load battle rooms.");
      return;
    }
    if (!client) {
      setStatus("Supabase client did not load. Check your connection or content blocker.", "error");
      return;
    }
    setStatus(currentUser ? "Loading players and challenges…" : "Loading public players…", "loading");
    refreshPlayerDirectory();
    if (!currentUser) {
      setListMessage("online-inbox", "Sign in to view your inbox.");
      setListMessage("online-outbox", "Sign in to view sent challenges.");
      setListMessage("online-battles", "Sign in to view your matches.");
      if (navigator.onLine) setStatus("Signed out — public player directory can be browsed; sign in to challenge players.", "info");
      return;
    }
    refreshBattleList();
    callFunction("list_teams", {}, true).then(function (data) {
      remoteTeams = getArray(data, ["teams"]);
      return callFunction("list_challenges", { limit: 50 }, true);
    }).then(function (data) {
      var challenges = getArray(data, ["challenges"]);
      renderChallengeGroup("online-inbox", challenges.filter(function (item) { return item.opponent_id === currentUser.id; }), "incoming");
      renderChallengeGroup("online-outbox", challenges.filter(function (item) { return item.challenger_id === currentUser.id; }), "outgoing");
      setStatus("Signed in as " + safeText(currentUser.email, "player", 254), "success");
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

  function loadProfileVisibility(userId) {
    profileVisibilityLoaded = false;
    profileVisibility = "private";
    showSession();
    callFunction("get_profile_visibility", {}, true).then(function (data) {
      if (!currentUser || currentUser.id !== userId) return;
      profileVisibility = data.profile_visibility === "public" ? "public" : "private";
      profileVisibilityLoaded = true;
      showSession();
    }).catch(function (error) {
      if (!currentUser || currentUser.id !== userId) return;
      setStatus("Could not load profile privacy: " + safeText(error.message, "request failed", 180), "warning");
      showSession();
    });
  }

  function setProfileVisibility(visibility) {
    if (!currentUser || busy || !profileVisibilityLoaded) return;
    var previous = profileVisibility;
    var next = visibility === "public" ? "public" : "private";
    byId("online-profile-public").checked = next === "public";
    setBusy(true);
    setStatus(next === "public" ? "Making your profile public…" : "Making your profile private…", "loading");
    callFunction("set_profile_visibility", { visibility: next }, true).then(function (data) {
      profileVisibility = data.profile_visibility === "public" ? "public" : "private";
      profileVisibilityLoaded = true;
      setStatus(profileVisibility === "public"
        ? "Your profile is public and can appear in the player directory."
        : "Your profile is private and hidden from the player directory.", "success");
      return refreshPlayerDirectory();
    }).catch(function (error) {
      profileVisibility = previous;
      byId("online-profile-public").checked = previous === "public";
      setStatus("Could not update profile privacy: " + safeText(error.message, "request failed", 180), "error");
    }).finally(function () {
      setBusy(false);
      showSession();
    });
  }

  function getPresenceSessionId() {
    if (presenceSessionId) return presenceSessionId;
    var key = "shurikendex.online.presence-session";
    var uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
    try {
      var stored = window.sessionStorage.getItem(key);
      if (stored && uuidPattern.test(stored)) {
        presenceSessionId = stored;
        return presenceSessionId;
      }
    } catch (_error) { /* Session storage may be unavailable in a restricted context. */ }
    if (window.crypto && typeof window.crypto.randomUUID === "function") {
      presenceSessionId = window.crypto.randomUUID();
    } else if (window.crypto && typeof window.crypto.getRandomValues === "function") {
      var bytes = new Uint8Array(16);
      window.crypto.getRandomValues(bytes);
      bytes[6] = (bytes[6] & 15) | 64;
      bytes[8] = (bytes[8] & 63) | 128;
      var hex = Array.prototype.map.call(bytes, function (byte) { return byte.toString(16).padStart(2, "0"); }).join("");
      presenceSessionId = hex.slice(0, 8) + "-" + hex.slice(8, 12) + "-" + hex.slice(12, 16) + "-" + hex.slice(16, 20) + "-" + hex.slice(20);
    } else {
      throw new Error("A secure browser random-number generator is required for presence.");
    }
    try { window.sessionStorage.setItem(key, presenceSessionId); } catch (_error) { /* Memory-only session is still valid. */ }
    return presenceSessionId;
  }

  function sendPresence(online) {
    if (!currentUser || !navigator.onLine) return Promise.resolve();
    var action = online ? "presence_heartbeat" : "presence_leave";
    try {
      return callFunction(action, { session_id: getPresenceSessionId() }, true);
    } catch (error) {
      return Promise.reject(error);
    }
  }

  function heartbeatPresence() {
    if (presenceRequestPending || !currentUser || !panelWasOpen || document.visibilityState === "hidden") return;
    presenceRequestPending = true;
    presenceRequestPromise = sendPresence(true).then(refreshPlayerDirectory).catch(function (error) {
      setStatus("Presence update failed: " + safeText(error.message, "request failed", 180), "warning");
    }).finally(function () {
      presenceRequestPending = false;
      presenceRequestPromise = null;
    });
  }

  function leavePresence() {
    var pending = presenceRequestPromise || Promise.resolve();
    return pending.catch(function () { /* Continue to expire the lease if a heartbeat failed. */ })
      .then(function () { return sendPresence(false); });
  }

  function stopPresenceHeartbeat(markOffline) {
    if (presenceTimer) window.clearInterval(presenceTimer);
    presenceTimer = null;
    if (markOffline && currentUser && navigator.onLine) {
      leavePresence().then(refreshPlayerDirectory).catch(function () { /* The lease expires automatically if offline. */ });
    }
  }

  function syncPresenceHeartbeat() {
    if (presenceTimer) window.clearInterval(presenceTimer);
    presenceTimer = null;
    if (!currentUser || !panelWasOpen || !navigator.onLine || document.visibilityState === "hidden") return;
    heartbeatPresence();
    presenceTimer = window.setInterval(heartbeatPresence, 20000);
  }

  function updateSessionUser(user) {
    var previousId = currentUser && currentUser.id;
    currentUser = user || null;
    var nextId = currentUser && currentUser.id;
    if (nextId !== previousId) {
      profileVisibility = "private";
      profileVisibilityLoaded = false;
      if (currentUser) loadProfileVisibility(currentUser.id);
    }
    if (!currentUser) {
      profileVisibility = "private";
      profileVisibilityLoaded = false;
      stopPresenceHeartbeat(false);
    }
    showSession();
    if (panelWasOpen) {
      refreshOnline();
      syncPresenceHeartbeat();
    }
  }

  function openPanel() {
    var panel = byId("online-panel");
    panel.hidden = false;
    panelWasOpen = true;
    document.body.classList.add("online-panel-open");
    if (!currentUser) byId("online-email").focus();
    showSession();
    refreshOnline();
    syncPresenceHeartbeat();
    if (!battlePollTimer) {
      battlePollTimer = window.setInterval(function () {
        if (panelWasOpen && currentUser && navigator.onLine && document.visibilityState !== "hidden") refreshBattleList();
      }, 5000);
    }
  }

  function closePanel() {
    stopPresenceHeartbeat(true);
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
  byId("online-profile-public").addEventListener("change", function (event) {
    setProfileVisibility(event.currentTarget.checked ? "public" : "private");
  });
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
    leavePresence().catch(function () { /* The server lease expires automatically if offline. */ }).then(function () {
      return client.auth.signOut();
    }).then(function (result) {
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
  document.addEventListener("visibilitychange", function () {
    if (!panelWasOpen || !currentUser) return;
    if (document.visibilityState === "hidden") stopPresenceHeartbeat(true);
    else { refreshOnline(); syncPresenceHeartbeat(); }
  });
  window.addEventListener("online", function () {
    if (panelWasOpen) {
      refreshOnline();
      syncPresenceHeartbeat();
    }
  });
  window.addEventListener("offline", function () {
    stopPresenceHeartbeat(false);
    if (panelWasOpen) refreshOnline();
  });

  if (window.supabase && typeof window.supabase.createClient === "function") {
    client = window.supabase.createClient(SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY, {
      auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: true }
    });
    client.auth.onAuthStateChange(function (_event, session) {
      updateSessionUser(session && session.user ? session.user : null);
    });
    client.auth.getSession().then(function (result) {
      if (result.error) throw result.error;
      updateSessionUser(result.data && result.data.session ? result.data.session.user : null);
    }).catch(function (error) {
      setStatus("Could not restore sign-in session: " + safeText(error.message, "session unavailable", 180), "error");
      showSession();
    });
  } else {
    setStatus("Supabase client library did not load. Offline play remains available.", "warning");
  }
  showSession();
})();
