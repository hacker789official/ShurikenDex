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
  var battlePollTimer = null;
  var socialPollTimer = null;
  var socialRefreshPromise = null;
  var socialRefreshAgain = false;
  var socialSearchPending = false;
  var selectedConversation = null;
  var messageRows = [];
  var messageCursor = null;
  var messageHasOlder = false;
  var messageOlderPagesLoaded = false;
  var messagePendingOlder = false;
  var messagePendingRefresh = false;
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

  function addHealthRow(root, label, hp, maxHp, active) {
    var maximum = Number.isFinite(maxHp) ? Math.max(1, Math.trunc(maxHp)) : 1;
    var current = Number.isFinite(hp) ? Math.max(0, Math.min(maximum, Math.trunc(hp))) : 0;
    var value = Math.floor((current / maximum) * 100);
    var row = document.createElement("div");
    row.className = "online-health-row";
    var name = document.createElement("span");
    name.textContent = label + (active ? " · active" : "");
    var track = document.createElement("div");
    track.className = "online-health-track";
    track.setAttribute("role", "progressbar");
    track.setAttribute("aria-label", label + " hit points");
    track.setAttribute("aria-valuemin", "0");
    track.setAttribute("aria-valuemax", String(maximum));
    track.setAttribute("aria-valuenow", String(current));
    var fill = document.createElement("div");
    fill.className = "online-health-fill";
    fill.dataset.low = value <= 25 ? "true" : "false";
    fill.style.width = value + "%";
    track.appendChild(fill);
    var amount = document.createElement("span");
    amount.textContent = current + " / " + maximum + " HP";
    row.append(name, track, amount);
    root.appendChild(row);
  }

  function addBattleSide(root, label, side) {
    var section = document.createElement("section");
    section.className = "online-battle-side";
    var heading = document.createElement("strong");
    heading.textContent = label;
    section.appendChild(heading);
    if (!side || !Array.isArray(side.creatures) || !side.creatures.length) {
      var unavailable = document.createElement("p");
      unavailable.className = "online-help";
      unavailable.textContent = "Team status is not available.";
      section.appendChild(unavailable);
    } else {
      side.creatures.forEach(function (creature, index) {
        if (!creature || typeof creature !== "object") return;
        var name = safeText(creature.speciesId, "Pokémon " + String(index + 1), 100);
        addHealthRow(section, name, Number(creature.hp), Number(creature.maxHp), index === side.activeSlot);
      });
    }
    root.appendChild(section);
  }

  function battleEventText(event, battle, isChallenger) {
    if (!event || typeof event !== "object") return "";
    var ownSideName = isChallenger ? "left" : "right";
    var actorSide = event.side === "left" ? "left" : event.side === "right" ? "right" : null;
    var actorTeamName = actorSide === ownSideName ? "Your team" : "Opponent";
    var actorSpecies = "Pokémon";
    var publicSides = battle.state && battle.state.sides;
    var side = actorSide && publicSides && publicSides[actorSide];
    if (side && Array.isArray(side.creatures)) {
      var actor = side.creatures.find(function (creature) { return creature && creature.id === event.actorId; });
      if (actor) actorSpecies = safeText(actor.speciesId, actorSpecies, 80);
    }
    if (event.type === "move") {
      var damage = Number.isFinite(event.damage) ? Math.max(0, Math.trunc(event.damage)) : 0;
      return actorTeamName + "'s " + actorSpecies + " used " + safeText(event.moveId, "a move", 80) + " (" + damage + " damage).";
    }
    if (event.type === "faint") return safeText(event.creatureId, "A Pokémon", 80) + " fainted.";
    if (event.type === "switch") return actorTeamName + " sent out " + safeText(event.creatureId, "a Pokémon", 80) + ".";
    if (event.type === "status") return actorTeamName + " applied " + safeText(event.status, "a status", 24) + (event.applied ? "." : " (no effect).");
    if (event.type === "stage") return actorTeamName + " changed " + safeText(event.stat, "a stat", 12) + " stage from " +
      safeText(String(event.before), "0", 4) + " to " + safeText(String(event.after), "0", 4) + ".";
    if (event.type === "battle_end") return event.winner === ownSideName ? "Your team won the battle." : "The battle ended.";
    return "";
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
      heading.textContent = (battle.legacy === true ? "Archived battle · " : "Battle room · ") + opponentName;
      card.appendChild(heading);

      var state = battle.state && typeof battle.state === "object" ? battle.state : {};
      var publicSides = state.sides && typeof state.sides === "object" ? state.sides : {};
      var ownPublicSide = publicSides[isChallenger ? "left" : "right"];
      var otherPublicSide = publicSides[isChallenger ? "right" : "left"];
      if (battle.legacy === true) {
        var legacyNote = document.createElement("p");
        legacyNote.className = "online-help";
        legacyNote.textContent = "This room uses retired minimal-v1 rules and is read-only. Start a new challenge to play the current automatic VS battle.";
        card.appendChild(legacyNote);
      } else {
        var health = document.createElement("div");
        health.className = "online-battle-health";
        addBattleSide(health, "Your team", ownPublicSide);
        addBattleSide(health, opponentName, otherPublicSide);
        card.appendChild(health);
      }

      var status = safeText(battle.status, "unknown", 24);
      var turn = document.createElement("p");
      turn.className = "online-turn-status";
      if (battle.legacy === true) {
        turn.textContent = status === "completed" && battle.winner_id === currentUser.id
          ? "Legacy result: you won."
          : status === "completed" ? "Legacy match complete."
          : "Legacy match archived.";
      } else if (status === "completed") {
        turn.textContent = battle.winner_id === currentUser.id ? "You won" : "Match complete";
      } else if (status === "in_progress") {
        turn.textContent = "Battle actions resolve automatically; waiting for the next update.";
      } else {
        turn.textContent = "Match status: " + status;
      }
      card.appendChild(turn);

      var meta = document.createElement("p");
      meta.className = "online-battle-meta";
      meta.textContent = "Server revision " + safeText(String(battle.revision || "—"), "—", 12) +
        " · Moves resolved " + safeText(String(battle.turn_number || 0), "0", 12);
      card.appendChild(meta);
      var recentEvents = Array.isArray(battle.events) ? battle.events.slice(-8) : [];
      if (recentEvents.length) {
        var eventList = document.createElement("ul");
        eventList.className = "online-battle-events";
        recentEvents.forEach(function (event) {
          var text = battleEventText(event, battle, isChallenger);
          if (!text) return;
          var line = document.createElement("li");
          line.textContent = text;
          eventList.appendChild(line);
        });
        if (eventList.children.length) card.appendChild(eventList);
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

  function refreshPlayerDirectory() {
    if (!navigator.onLine || !client) return Promise.resolve();
    return callFunction("list_players", { limit: 50 }, false).then(renderPlayers).catch(function (error) {
      setListMessage("online-players", "Could not load public players.");
      setStatus("Player directory unavailable: " + safeText(error.message, "request failed", 180), "error");
    });
  }

  function socialPlayerName(player) {
    return safeText(player && player.display_name, safeText(player && player.handle, "Player", 60), 60);
  }

  function renderSocialSearchResults(data) {
    var players = getArray(data, ["players"]);
    var root = listContainer("online-search-results");
    if (!players.length) {
      setListMessage("online-search-results", "No players match that search.");
      return;
    }
    players.forEach(function (player) {
      if (!player || typeof player !== "object") return;
      var id = typeof player.player_id === "string" ? player.player_id : "";
      if (!id || id === (currentUser && currentUser.id)) return;
      var name = socialPlayerName(player);
      var card = entryCard(name, player.handle ? "@" + safeText(player.handle, "", 20) : "");
      card.classList.add("online-social-card");
      var addButton = document.createElement("button");
      addButton.type = "button";
      addButton.className = "online-action";
      addButton.textContent = "Send friend request";
      addButton.addEventListener("click", function () {
        addButton.disabled = true;
        callFunction("send_friend_request", { player_id: id }, true).then(function () {
          setStatus("Friend request sent to " + name + ".", "success");
          return refreshSocialState(true);
        }).catch(function (error) {
          setStatus("Could not send friend request: " + safeText(error.message, "request failed", 180), "error");
          addButton.disabled = false;
        });
      });
      card.appendChild(addButton);
      root.appendChild(card);
    });
    if (!root.children.length) setListMessage("online-search-results", "No players match that search.");
  }

  function renderFriends(data) {
    var friends = getArray(data, ["friends"]);
    var root = listContainer("online-friends");
    if (!friends.length) {
      setListMessage("online-friends", "You have no friends here yet. Search for a player to get started.");
      return;
    }
    friends.forEach(function (friend) {
      if (!friend || typeof friend !== "object" || typeof friend.player_id !== "string") return;
      var name = socialPlayerName(friend);
      var card = entryCard(name, friend.handle ? "@" + safeText(friend.handle, "", 20) : "");
      card.classList.add("online-social-card");
      var messageButton = document.createElement("button");
      messageButton.type = "button";
      messageButton.className = "online-action";
      messageButton.textContent = "Message";
      messageButton.setAttribute("aria-label", "Open direct messages with " + name);
      messageButton.addEventListener("click", function () { selectConversation(friend.player_id, name); });
      card.appendChild(messageButton);
      var removeButton = document.createElement("button");
      removeButton.type = "button";
      removeButton.className = "online-action online-action-secondary";
      removeButton.textContent = "Remove friend";
      removeButton.addEventListener("click", function () { removeFriend(friend.player_id, name, removeButton); });
      card.appendChild(removeButton);
      root.appendChild(card);
    });
    if (!root.children.length) setListMessage("online-friends", "You have no friends here yet. Search for a player to get started.");
  }

  function renderFriendRequests(data, direction) {
    var requests = getArray(data, ["requests"]);
    var targetId = direction === "inbox" ? "online-friend-inbox" : "online-friend-outbox";
    var root = listContainer(targetId);
    if (!requests.length) {
      setListMessage(targetId, direction === "inbox" ? "No incoming friend requests." : "No outgoing friend requests.");
      return;
    }
    requests.forEach(function (request) {
      if (!request || typeof request !== "object") return;
      var name = socialPlayerName(request);
      var card = entryCard(name, request.handle ? "@" + safeText(request.handle, "", 20) : "Request pending");
      card.classList.add("online-social-card");
      if (direction === "inbox" && typeof request.request_id === "string") {
        ["accept", "decline"].forEach(function (decision) {
          var button = document.createElement("button");
          button.type = "button";
          button.className = "online-action";
          button.textContent = decision === "accept" ? "Accept" : "Decline";
          button.addEventListener("click", function () {
            button.disabled = true;
            callFunction("respond_friend_request", { request_id: request.request_id, decision: decision }, true).then(function () {
              setStatus(decision === "accept" ? "Friend request accepted." : "Friend request declined.", "success");
              return refreshSocialState(true);
            }).catch(function (error) {
              setStatus("Could not respond to friend request: " + safeText(error.message, "request failed", 180), "error");
              button.disabled = false;
            });
          });
          card.appendChild(button);
        });
      }
      root.appendChild(card);
    });
    if (!root.children.length) setListMessage(targetId, direction === "inbox" ? "No incoming friend requests." : "No outgoing friend requests.");
  }

  function selectConversation(playerId, playerName) {
    selectedConversation = { id: playerId, name: playerName };
    messageRows = [];
    messageCursor = null;
    messageHasOlder = false;
    messageOlderPagesLoaded = false;
    byId("online-messages-older").hidden = true;
    byId("online-chat-title").textContent = "Direct messages with " + playerName;
    byId("online-message-form").hidden = false;
    byId("online-message-text").disabled = false;
    loadMessages();
    byId("online-message-text").focus();
  }

  function renderMessages(prependOlder) {
    var messages = messageRows.slice();
    messages.sort(function (a, b) { return Date.parse(a.created_at) - Date.parse(b.created_at); });
    var previousHeight = byId("online-messages").scrollHeight;
    var previousTop = byId("online-messages").scrollTop;
    var root = listContainer("online-messages");
    byId("online-messages-older").hidden = !messageHasOlder;
    if (!messages.length) {
      setListMessage("online-messages", "No messages yet. Say hello.");
      return;
    }
    messages.forEach(function (message) {
      if (!message || typeof message !== "object" || typeof message.text !== "string") return;
      var item = document.createElement("article");
      item.className = "online-message";
      item.dataset.own = String(message.sender_id === (currentUser && currentUser.id));
      var body = document.createElement("p");
      body.textContent = safeText(message.text, "", 1000);
      var time = document.createElement("time");
      var timestamp = typeof message.created_at === "string" ? Date.parse(message.created_at) : NaN;
      if (Number.isFinite(timestamp)) {
        time.dateTime = new Date(timestamp).toISOString();
        time.textContent = new Date(timestamp).toLocaleString();
      } else {
        time.textContent = "";
      }
      item.append(body, time);
      root.appendChild(item);
    });
    if (!root.children.length) setListMessage("online-messages", "No messages yet. Say hello.");
    else root.scrollTop = prependOlder ? root.scrollHeight - previousHeight + previousTop : root.scrollHeight;
  }

  function mergeMessages(existing, incoming) {
    var seen = Object.create(null);
    return existing.concat(incoming).filter(function (message) {
      var key = message && typeof message.message_id === "string"
        ? message.message_id
        : [message && message.sender_id, message && message.created_at, message && message.text].join("|");
      if (seen[key]) return false;
      seen[key] = true;
      return true;
    });
  }

  function loadMessages(older) {
    if (!currentUser || !selectedConversation || !navigator.onLine) return Promise.resolve();
    var playerId = selectedConversation.id;
    if (loadMessages.pending) {
      if (loadMessages.pendingPlayerId === playerId) {
        if (older) loadMessages.pendingOlder = true;
        else loadMessages.pendingRefresh = true;
        return loadMessages.pending;
      }
      return loadMessages.pending.then(function () {
        return selectedConversation && selectedConversation.id === playerId
          ? loadMessages(older)
          : undefined;
      });
    }
    if (older && (!messageHasOlder || !messageCursor)) return Promise.resolve();
    loadMessages.pendingPlayerId = playerId;
    var payload = { player_id: playerId, limit: 20 };
    if (older) payload.cursor = messageCursor;
    if (older) byId("online-messages-older").disabled = true;
    loadMessages.pending = callFunction("list_messages", payload, true).then(function (data) {
      if (selectedConversation && selectedConversation.id === playerId) {
        var incoming = getArray(data, ["messages"]);
        messageRows = older ? mergeMessages(incoming, messageRows) : mergeMessages(messageRows, incoming);
        if (older) {
          messageOlderPagesLoaded = true;
          messageCursor = data && data.next_cursor || null;
          messageHasOlder = !!(data && data.has_more && messageCursor);
        } else if (!messageOlderPagesLoaded) {
          messageCursor = data && data.next_cursor || null;
          messageHasOlder = !!(data && data.has_more && messageCursor);
        }
        renderMessages(older);
      }
    }).catch(function (error) {
      if (selectedConversation && selectedConversation.id === playerId) {
        setListMessage("online-messages", "Could not load this conversation. It will retry shortly.");
        setStatus("Could not load messages: " + safeText(error.message, "request failed", 180), "warning");
      }
    }).finally(function () {
      if (selectedConversation && selectedConversation.id === playerId) byId("online-messages-older").disabled = false;
      var loadOlder = loadMessages.pendingOlder;
      var loadAgain = loadMessages.pendingRefresh;
      loadMessages.pendingOlder = false;
      loadMessages.pendingRefresh = false;
      loadMessages.pending = null;
      loadMessages.pendingPlayerId = null;
      if (selectedConversation && selectedConversation.id === playerId) {
        if (loadOlder && messageHasOlder) return loadMessages(true);
        if (loadAgain) return loadMessages(false);
      }
    });
    return loadMessages.pending;
  }
  loadMessages.pending = null;
  loadMessages.pendingPlayerId = null;
  loadMessages.pendingOlder = false;
  loadMessages.pendingRefresh = false;

  function removeFriend(playerId, playerName, button) {
    if (!window.confirm("Remove " + playerName + " from your friends?")) return;
    button.disabled = true;
    callFunction("remove_friend", { player_id: playerId }, true).then(function () {
      if (selectedConversation && selectedConversation.id === playerId) {
        selectedConversation = null;
        messageRows = [];
        messageCursor = null;
        messageHasOlder = false;
        messageOlderPagesLoaded = false;
        byId("online-messages-older").hidden = true;
        byId("online-chat-title").textContent = "Choose a friend to start a conversation";
        byId("online-message-form").hidden = true;
        setListMessage("online-messages", "Select a friend to view direct messages.");
      }
      setStatus("Removed " + playerName + " from your friends.", "success");
      return refreshSocialState(true);
    }).catch(function (error) {
      setStatus("Could not remove friend: " + safeText(error.message, "request failed", 180), "error");
      button.disabled = false;
    });
  }

  function refreshSocialState(force) {
    if (!currentUser || !panelWasOpen || document.visibilityState === "hidden" || !navigator.onLine) return Promise.resolve();
    if (socialRefreshPromise) {
      if (force) socialRefreshAgain = true;
      return socialRefreshPromise;
    }
    var requests = [
      callFunction("list_friends", { limit: 50 }, true).then(renderFriends).catch(function () {
        setListMessage("online-friends", "Could not load your friends. Refresh to retry.");
      }),
      callFunction("list_friend_requests", { direction: "inbox", limit: 50 }, true).then(function (data) { renderFriendRequests(data, "inbox"); }).catch(function () {
        setListMessage("online-friend-inbox", "Could not load incoming friend requests.");
      }),
      callFunction("list_friend_requests", { direction: "outbox", limit: 50 }, true).then(function (data) { renderFriendRequests(data, "outbox"); }).catch(function () {
        setListMessage("online-friend-outbox", "Could not load outgoing friend requests.");
      })
    ];
    if (selectedConversation) requests.push(loadMessages());
    socialRefreshPromise = Promise.all(requests).finally(function () {
      var refreshAgain = socialRefreshAgain;
      socialRefreshAgain = false;
      socialRefreshPromise = null;
      if (refreshAgain) return refreshSocialState();
    });
    return socialRefreshPromise;
  }

  function refreshOnline() {
    if (!navigator.onLine) {
      setStatus("Offline — online features are unavailable. Your local game and gameData save are unchanged.", "warning");
      setListMessage("online-players", "Connect to the internet to browse public players.");
      setListMessage("online-inbox", "Connect to the internet to load challenges.");
      setListMessage("online-outbox", "Connect to the internet to load challenges.");
      setListMessage("online-battles", "Connect to the internet to load battle rooms.");
      setListMessage("online-friends", "Connect to the internet to load friends.");
      setListMessage("online-friend-inbox", "Connect to the internet to load friend requests.");
      setListMessage("online-friend-outbox", "Connect to the internet to load friend requests.");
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
      setListMessage("online-friends", "Sign in to view your friends.");
      setListMessage("online-friend-inbox", "Sign in to view friend requests.");
      setListMessage("online-friend-outbox", "Sign in to view sent friend requests.");
      setListMessage("online-messages", "Sign in and choose a friend to message.");
      if (navigator.onLine) setStatus("Signed out — public player directory can be browsed; sign in to challenge players.", "info");
      return;
    }
    refreshSocialState();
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
      var emptyIvs = { hp: 0, atk: 0, def: 0, satk: 0, sdef: 0, spe: 0 };
      if (!pokemonId) {
        slots.push({ slot: i, pokemonId: null, level: 1, ivs: emptyIvs, moves: [] });
        continue;
      }
      var localPokemon = typeof pkmn !== "undefined" && pkmn ? pkmn[pokemonId] : null;
      if (!localPokemon || typeof localPokemon !== "object") throw new Error("Could not read local data for " + safeText(pokemonId, "selected Pokémon", 80) + ".");
      var localIvs = localPokemon.ivs && typeof localPokemon.ivs === "object" ? localPokemon.ivs : {};
      var ivs = {};
      ["hp", "atk", "def", "satk", "sdef", "spe"].forEach(function (stat) {
        var raw = Number(localIvs[stat]);
        ivs[stat] = Number.isFinite(raw) ? Math.max(0, Math.min(6, Math.trunc(raw))) : 0;
      });
      var equippedMoves = localPokemon.moves && typeof localPokemon.moves === "object" ? localPokemon.moves : {};
      var moves = ["slot1", "slot2", "slot3", "slot4"].map(function (moveSlot) {
        return equippedMoves[moveSlot];
      }).filter(function (moveId) { return typeof moveId === "string" && moveId.trim().length > 0; }).slice(0, 4);
      var level = Number(localPokemon.level);
      slots.push({
        slot: i,
        pokemonId: pokemonId,
        level: Number.isFinite(level) ? Math.max(1, Math.min(100, Math.trunc(level))) : 1,
        ivs: ivs,
        moves: moves,
      });
    }
    var teamName = safeText(selected.name, "Team " + String(teamKey).replace("preview", ""), 40);
    return {
      schemaVersion: 2,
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

  function syncSocialPolling() {
    if (socialPollTimer) window.clearInterval(socialPollTimer);
    socialPollTimer = null;
    if (!currentUser || !panelWasOpen || !navigator.onLine || document.visibilityState === "hidden") return;
    socialPollTimer = window.setInterval(refreshSocialState, 20000);
  }

  function updateSessionUser(user) {
    var previousId = currentUser && currentUser.id;
    currentUser = user || null;
    var nextId = currentUser && currentUser.id;
    if (nextId !== previousId) {
      selectedConversation = null;
      byId("online-chat-title").textContent = "Choose a friend to start a conversation";
      byId("online-message-form").hidden = true;
      byId("online-message-text").value = "";
      setListMessage("online-messages", currentUser ? "Select a friend to view direct messages." : "Sign in and choose a friend to message.");
      profileVisibility = "private";
      profileVisibilityLoaded = false;
      if (currentUser) loadProfileVisibility(currentUser.id);
    }
    if (!currentUser) {
      profileVisibility = "private";
      profileVisibilityLoaded = false;
      stopPresenceHeartbeat(false);
      syncSocialPolling();
    }
    showSession();
    if (panelWasOpen) {
      refreshOnline();
      syncPresenceHeartbeat();
      syncSocialPolling();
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
    syncSocialPolling();
    if (!battlePollTimer) {
      battlePollTimer = window.setInterval(function () {
        if (panelWasOpen && currentUser && navigator.onLine && document.visibilityState !== "hidden") refreshBattleList();
      }, 2000);
    }
  }

  function closePanel() {
    stopPresenceHeartbeat(true);
    byId("online-panel").hidden = true;
    panelWasOpen = false;
    document.body.classList.remove("online-panel-open");
    if (socialPollTimer) window.clearInterval(socialPollTimer);
    socialPollTimer = null;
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
  byId("online-search-form").addEventListener("submit", function (event) {
    event.preventDefault();
    if (!currentUser) { setStatus("Sign in to search for players.", "warning"); return; }
    if (socialSearchPending) return;
    var query = byId("online-search-query").value.trim();
    if (Array.from(query).length < 2 || Array.from(query).length > 32) {
      setStatus("Enter 2 to 32 characters to search for players.", "warning");
      return;
    }
    socialSearchPending = true;
    byId("online-search-button").disabled = true;
    setListMessage("online-search-results", "Searching players…");
    callFunction("search_players", { query: query, limit: 20 }, true).then(function (data) {
      renderSocialSearchResults(data);
      setStatus("Player search complete.", "success");
    }).catch(function (error) {
      setListMessage("online-search-results", "Could not search players. Try again.");
      setStatus("Player search failed: " + safeText(error.message, "request failed", 180), "error");
    }).finally(function () {
      socialSearchPending = false;
      byId("online-search-button").disabled = false;
    });
  });
  byId("online-messages-older").addEventListener("click", function () { loadMessages(true); });
  byId("online-message-form").addEventListener("submit", function (event) {
    event.preventDefault();
    if (!currentUser || !selectedConversation) { setStatus("Choose a friend and sign in before sending a message.", "warning"); return; }
    var messageText = byId("online-message-text").value.trim();
    var characterCount = Array.from(messageText).length;
    if (!characterCount || characterCount > 1000 || /[\u0000-\u001f\u007f-\u009f]/.test(messageText)) {
      setStatus("Messages must contain 1 to 1000 characters and no control characters.", "warning");
      return;
    }
    var recipientId = selectedConversation.id;
    var sendButton = byId("online-message-send");
    sendButton.disabled = true;
    byId("online-message-text").disabled = true;
    callFunction("send_message", { recipient_id: recipientId, text: messageText }, true).then(function () {
      byId("online-message-text").value = "";
      setStatus("Message sent.", "success");
      return loadMessages(false);
    }).catch(function (error) {
      setStatus("Could not send message: " + safeText(error.message, "request failed", 180), "error");
    }).finally(function () {
      sendButton.disabled = false;
      byId("online-message-text").disabled = !selectedConversation;
    });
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
    syncSocialPolling();
  });
  window.addEventListener("online", function () {
    if (panelWasOpen) {
      refreshOnline();
      syncPresenceHeartbeat();
      syncSocialPolling();
    }
  });
  window.addEventListener("offline", function () {
    stopPresenceHeartbeat(false);
    syncSocialPolling();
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
