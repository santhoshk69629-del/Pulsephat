// Frontend WebSocket Chat Controller (Vanilla JS)
// Demonstrates DOM Event Handling: click, keypress (Enter to send), and input (typing indicator).

(() => {
  const state = {
    ws: null,
    username: null,
    authMode: "auto",
    activeChat: { scope: "PUBLIC", target: "public" },
    onlineUsers: [],
    registeredUsers: [],
    groups: [],
    messagesByRoom: new Map(), // roomKey -> Array<Message>
    unreadByRoom: new Map(),   // roomKey -> number
    typingTimers: new Map(),   // "scope:target:sender" -> timeoutId
    typingSendTimer: null,
    isCurrentlyTyping: false
  };

  // DOM Elements
  const authOverlay = document.getElementById("auth-overlay");
  const authForm = document.getElementById("auth-form");
  const usernameInput = document.getElementById("username-input");
  const authError = document.getElementById("auth-error");
  const modeTabs = document.querySelectorAll(".mode-tab");

  const appShell = document.getElementById("app-shell");
  const sidebar = document.getElementById("sidebar");
  const mobileMenuBtn = document.getElementById("mobile-menu-btn");
  const myAvatar = document.getElementById("my-avatar");
  const myUsername = document.getElementById("my-username");
  const connectionStatus = document.getElementById("connection-status");
  const logoutBtn = document.getElementById("logout-btn");
  const searchInput = document.getElementById("sidebar-search-input");

  const publicRoomBtn = document.getElementById("public-room-btn");
  const unreadPublic = document.getElementById("unread-public");
  const toggleCreateGroupBtn = document.getElementById("toggle-create-group-btn");
  const createGroupForm = document.getElementById("create-group-form");
  const newGroupInput = document.getElementById("new-group-input");
  const groupsListEl = document.getElementById("groups-list");
  const usersListEl = document.getElementById("users-list");
  const onlineCountLabel = document.getElementById("online-count-label");

  const activeAvatar = document.getElementById("active-avatar");
  const activeTitle = document.getElementById("active-title");
  const activeSubtitle = document.getElementById("active-subtitle");
  const typingIndicator = document.getElementById("typing-indicator");
  const leaveGroupBtn = document.getElementById("leave-group-btn");
  const toastBanner = document.getElementById("toast-banner");
  const messagesContainer = document.getElementById("messages-container");
  const emptyState = document.getElementById("empty-state");
  const messageInput = document.getElementById("message-input");
  const sendBtn = document.getElementById("send-btn");

  // Resolve WebSocket URL: port 8081 when served by Java StaticHttpServer (8080), or same-origin /ws otherwise
  function getWebSocketUrl() {
    const host = window.location.hostname || "localhost";
    if (window.location.port === "8080" || window.location.protocol === "file:") {
      return `ws://${host}:8081`;
    }
    const proto = window.location.protocol === "https:" ? "wss:" : "ws:";
    return `${proto}//${window.location.host}/ws`;
  }

  function connectAndAuthenticate(username, mode) {
    if (state.ws && state.ws.readyState === WebSocket.OPEN) {
      sendJson({ type: "login", username, mode });
      return;
    }

    const ws = new WebSocket(getWebSocketUrl());
    state.ws = ws;

    ws.onopen = () => {
      updateConnectionBadge(true);
      sendJson({ type: "login", username, mode });
    };

    ws.onmessage = (event) => {
      try {
        const data = JSON.parse(event.data);
        handleServerEvent(data);
      } catch (err) {
        console.error("Failed to parse JSON frame:", err);
      }
    };

    ws.onclose = () => {
      updateConnectionBadge(false);
    };

    ws.onerror = () => {
      showAuthError("Unable to reach chat server. Ensure the Java backend is running.");
    };
  }

  function sendJson(obj) {
    if (state.ws && state.ws.readyState === WebSocket.OPEN) {
      state.ws.send(JSON.stringify(obj));
    } else {
      showToast("Not connected to server.");
    }
  }

  function handleServerEvent(data) {
    switch (data.type) {
      case "login_success":
        state.username = data.username;
        state.onlineUsers = data.onlineUsers || [];
        state.registeredUsers = data.registeredUsers || [];
        state.groups = data.groups || [];
        authOverlay.classList.add("hidden");
        appShell.classList.remove("hidden");
        authError.classList.add("hidden");
        myUsername.textContent = state.username;
        myAvatar.textContent = state.username.slice(0, 2).toUpperCase();
        renderSidebar();
        openChat("PUBLIC", "public");
        break;

      case "presence_update":
        state.onlineUsers = data.onlineUsers || [];
        state.registeredUsers = data.registeredUsers || [];
        renderSidebar();
        updateHeaderSubtitle();
        break;

      case "groups_update":
        state.groups = data.groups || [];
        renderSidebar();
        updateHeaderSubtitle();
        break;

      case "history": {
        const key = roomKey(data.scope, data.target);
        state.messagesByRoom.set(key, data.messages || []);
        if (isCurrentRoom(data.scope, data.target)) {
          renderMessages();
        }
        break;
      }

      case "chat_message":
        handleIncomingChatMessage(data);
        break;

      case "typing":
        handleIncomingTyping(data);
        break;

      case "error":
        if (!state.username) {
          showAuthError(data.message);
        } else {
          showToast(data.message);
        }
        break;
    }
  }

  function handleIncomingChatMessage(msg) {
    let scope = "PUBLIC";
    let target = "public";

    if (msg.messageType === "PRIVATE") {
      scope = "PRIVATE";
      target = msg.sender.toLowerCase() === state.username.toLowerCase() ? msg.recipient : msg.sender;
    } else if (msg.messageType === "GROUP" || (msg.messageType === "SYSTEM" && msg.targetScope === "GROUP")) {
      scope = "GROUP";
      target = msg.groupName || msg.targetId;
    }

    const key = roomKey(scope, target);
    const list = state.messagesByRoom.get(key) || [];
    if (!list.some((m) => m.id === msg.id)) {
      list.push(msg);
      list.sort((a, b) => a.timestamp - b.timestamp);
      state.messagesByRoom.set(key, list);
    }

    if (isCurrentRoom(scope, target)) {
      renderMessages();
    } else {
      state.unreadByRoom.set(key, (state.unreadByRoom.get(key) || 0) + 1);
      renderSidebar();
    }
  }

  function handleIncomingTyping(data) {
    let matchesCurrent = false;
    if (data.scope === "PUBLIC" && state.activeChat.scope === "PUBLIC") {
      matchesCurrent = true;
    } else if (
      data.scope === "PRIVATE" &&
      state.activeChat.scope === "PRIVATE" &&
      data.sender.toLowerCase() === state.activeChat.target.toLowerCase()
    ) {
      matchesCurrent = true;
    } else if (
      data.scope === "GROUP" &&
      state.activeChat.scope === "GROUP" &&
      data.target.toLowerCase() === state.activeChat.target.toLowerCase()
    ) {
      matchesCurrent = true;
    }

    if (!matchesCurrent) return;

    const timerKey = `${data.scope}:${data.target}:${data.sender}`;
    if (state.typingTimers.has(timerKey)) {
      clearTimeout(state.typingTimers.get(timerKey));
      state.typingTimers.delete(timerKey);
    }

    if (data.isTyping) {
      typingIndicator.textContent = `${data.sender} is typing...`;
      const tid = setTimeout(() => {
        typingIndicator.textContent = "";
        state.typingTimers.delete(timerKey);
      }, 2500);
      state.typingTimers.set(timerKey, tid);
    } else {
      typingIndicator.textContent = "";
    }
  }

  function openChat(scope, target) {
    state.activeChat = { scope, target };
    const key = roomKey(scope, target);
    state.unreadByRoom.set(key, 0);
    typingIndicator.textContent = "";
    sidebar.classList.remove("open");

    if (scope === "PUBLIC") {
      activeAvatar.className = "avatar avatar-channel";
      activeAvatar.textContent = "#";
      activeTitle.textContent = "Public Room";
      leaveGroupBtn.classList.add("hidden");
    } else if (scope === "GROUP") {
      activeAvatar.className = "avatar avatar-group";
      activeAvatar.textContent = target.slice(0, 2).toUpperCase();
      activeTitle.textContent = target;
      leaveGroupBtn.classList.remove("hidden");
    } else {
      activeAvatar.className = "avatar";
      activeAvatar.textContent = target.slice(0, 2).toUpperCase();
      activeTitle.textContent = target;
      leaveGroupBtn.classList.add("hidden");
    }

    updateHeaderSubtitle();
    renderSidebar();
    renderMessages();
    sendJson({ type: "get_history", scope, target });
    messageInput.focus();
  }

  function updateHeaderSubtitle() {
    const { scope, target } = state.activeChat;
    if (scope === "PUBLIC") {
      activeSubtitle.textContent = `${state.onlineUsers.length} user(s) online`;
    } else if (scope === "GROUP") {
      const grp = state.groups.find((g) => g.name.toLowerCase() === target.toLowerCase());
      activeSubtitle.textContent = grp
        ? `${grp.members.length} members: ${grp.members.join(", ")}`
        : "Group chat";
    } else {
      const isOnline = state.onlineUsers.some((u) => u.toLowerCase() === target.toLowerCase());
      activeSubtitle.textContent = isOnline ? "Online · Direct Message" : "Offline · Saved history";
    }
  }

  function renderSidebar() {
    const query = searchInput.value.trim().toLowerCase();

    // Public room active & unread state
    publicRoomBtn.classList.toggle("active", state.activeChat.scope === "PUBLIC");
    const pubUnread = state.unreadByRoom.get("PUBLIC:public") || 0;
    unreadPublic.textContent = pubUnread;
    unreadPublic.classList.toggle("hidden", pubUnread === 0);

    // Groups list
    groupsListEl.innerHTML = "";
    const filteredGroups = state.groups.filter((g) => g.name.toLowerCase().includes(query));
    if (filteredGroups.length === 0) {
      const empty = document.createElement("div");
      empty.className = "chat-item-sub";
      empty.style.padding = "6px 16px";
      empty.textContent = "No groups yet. Click + New to create one.";
      groupsListEl.appendChild(empty);
    } else {
      filteredGroups.forEach((group) => {
        const isMember = group.members.some((m) => m.toLowerCase() === state.username.toLowerCase());
        const item = document.createElement("div");
        item.className = "chat-item" + (isCurrentRoom("GROUP", group.name) ? " active" : "");

        const unread = state.unreadByRoom.get(roomKey("GROUP", group.name)) || 0;
        item.innerHTML = `
          <div class="avatar avatar-group">${escapeHtml(group.name.slice(0, 2).toUpperCase())}</div>
          <div class="chat-item-body">
            <div class="chat-item-top">
              <span class="chat-item-name">${escapeHtml(group.name)}</span>
              ${unread > 0 ? `<span class="unread-count">${unread}</span>` : ""}
            </div>
            <span class="chat-item-sub">${group.members.length} member(s)</span>
          </div>
        `;

        if (!isMember) {
          const joinBtn = document.createElement("button");
          joinBtn.type = "button";
          joinBtn.className = "group-join-btn";
          joinBtn.textContent = "Join";
          joinBtn.addEventListener("click", (e) => {
            e.stopPropagation();
            sendJson({ type: "join_group", groupName: group.name });
            openChat("GROUP", group.name);
          });
          item.appendChild(joinBtn);
        } else {
          item.addEventListener("click", () => openChat("GROUP", group.name));
        }

        groupsListEl.appendChild(item);
      });
    }

    // Users list (online users first, then offline registered users)
    const onlineSet = new Set(state.onlineUsers.map((u) => u.toLowerCase()));
    const allUsers = Array.from(new Set([...state.onlineUsers, ...state.registeredUsers]))
      .filter((u) => u.toLowerCase() !== state.username.toLowerCase())
      .filter((u) => u.toLowerCase().includes(query))
      .sort((a, b) => {
        const aOn = onlineSet.has(a.toLowerCase()) ? 0 : 1;
        const bOn = onlineSet.has(b.toLowerCase()) ? 0 : 1;
        return aOn !== bOn ? aOn - bOn : a.localeCompare(b);
      });

    onlineCountLabel.textContent = `${state.onlineUsers.length} online`;
    usersListEl.innerHTML = "";

    if (allUsers.length === 0) {
      const empty = document.createElement("div");
      empty.className = "chat-item-sub";
      empty.style.padding = "6px 16px";
      empty.textContent = "No other users yet. Open another tab to test!";
      usersListEl.appendChild(empty);
    } else {
      allUsers.forEach((user) => {
        const isOnline = onlineSet.has(user.toLowerCase());
        const unread = state.unreadByRoom.get(roomKey("PRIVATE", user)) || 0;
        const btn = document.createElement("button");
        btn.type = "button";
        btn.className = "chat-item" + (isCurrentRoom("PRIVATE", user) ? " active" : "");
        btn.innerHTML = `
          <div class="avatar">
            ${escapeHtml(user.slice(0, 2).toUpperCase())}
            <span class="presence-dot ${isOnline ? "online" : ""}"></span>
          </div>
          <div class="chat-item-body">
            <div class="chat-item-top">
              <span class="chat-item-name">${escapeHtml(user)}</span>
              ${unread > 0 ? `<span class="unread-count">${unread}</span>` : ""}
            </div>
            <span class="chat-item-sub">${isOnline ? "Online" : "Offline"}</span>
          </div>
        `;
        btn.addEventListener("click", () => openChat("PRIVATE", user));
        usersListEl.appendChild(btn);
      });
    }
  }

  function renderMessages() {
    const key = roomKey(state.activeChat.scope, state.activeChat.target);
    const messages = state.messagesByRoom.get(key) || [];

    // Clear existing nodes except emptyState
    Array.from(messagesContainer.children).forEach((child) => {
      if (child !== emptyState) child.remove();
    });

    if (messages.length === 0) {
      emptyState.classList.remove("hidden");
      return;
    }
    emptyState.classList.add("hidden");

    messages.forEach((msg) => {
      const row = document.createElement("div");
      if (msg.messageType === "SYSTEM") {
        row.className = "msg-row system";
        row.innerHTML = `<div class="system-chip">${escapeHtml(msg.content)} · <span class="msg-time">${escapeHtml(msg.formattedTime)}</span></div>`;
      } else {
        const isMine = msg.sender.toLowerCase() === state.username.toLowerCase();
        row.className = `msg-row ${isMine ? "outgoing" : "incoming"}`;
        row.innerHTML = `
          <div class="msg-bubble">
            ${!isMine ? `<div class="msg-sender">${escapeHtml(msg.sender)}</div>` : ""}
            <div class="msg-body">${escapeHtml(msg.content)}</div>
            <div class="msg-meta">
              <span class="msg-time">${escapeHtml(msg.formattedTime)}</span>
            </div>
          </div>
        `;
      }
      messagesContainer.appendChild(row);
    });

    messagesContainer.scrollTop = messagesContainer.scrollHeight;
  }

  function sendCurrentMessage() {
    const content = messageInput.value.trim();
    if (!content) return;

    // Support /msg <user> <text> from ANY active view
    if (content.startsWith("/msg ")) {
      sendJson({ type: "public_message", content });
    } else if (state.activeChat.scope === "PUBLIC") {
      sendJson({ type: "public_message", content });
    } else if (state.activeChat.scope === "PRIVATE") {
      sendJson({ type: "private_message", recipient: state.activeChat.target, content });
    } else if (state.activeChat.scope === "GROUP") {
      sendJson({ type: "group_message", groupName: state.activeChat.target, content });
    }

    messageInput.value = "";
    emitTyping(false);
  }

  function emitTyping(isTyping) {
    if (!state.username) return;
    if (state.isCurrentlyTyping !== isTyping) {
      state.isCurrentlyTyping = isTyping;
      sendJson({
        type: "typing",
        scope: state.activeChat.scope,
        target: state.activeChat.target,
        isTyping
      });
    }
    if (isTyping) {
      clearTimeout(state.typingSendTimer);
      state.typingSendTimer = setTimeout(() => emitTyping(false), 1800);
    }
  }

  // Event Listeners (click, keypress, input)
  modeTabs.forEach((tab) => {
    tab.addEventListener("click", () => {
      modeTabs.forEach((t) => t.classList.remove("active"));
      tab.classList.add("active");
      state.authMode = tab.dataset.mode;
    });
  });

  authForm.addEventListener("submit", (e) => {
    e.preventDefault();
    const username = usernameInput.value.trim();
    if (!username) {
      showAuthError("Please enter a username.");
      return;
    }
    authError.classList.add("hidden");
    connectAndAuthenticate(username, state.authMode);
  });

  publicRoomBtn.addEventListener("click", () => openChat("PUBLIC", "public"));

  toggleCreateGroupBtn.addEventListener("click", () => {
    createGroupForm.classList.toggle("hidden");
    if (!createGroupForm.classList.contains("hidden")) {
      newGroupInput.focus();
    }
  });

  createGroupForm.addEventListener("submit", (e) => {
    e.preventDefault();
    const name = newGroupInput.value.trim();
    if (!name) return;
    sendJson({ type: "create_group", groupName: name });
    newGroupInput.value = "";
    createGroupForm.classList.add("hidden");
    openChat("GROUP", name);
  });

  leaveGroupBtn.addEventListener("click", () => {
    if (state.activeChat.scope === "GROUP") {
      sendJson({ type: "leave_group", groupName: state.activeChat.target });
      openChat("PUBLIC", "public");
    }
  });

  searchInput.addEventListener("input", () => renderSidebar());

  sendBtn.addEventListener("click", sendCurrentMessage);

  messageInput.addEventListener("keypress", (e) => {
    if (e.key === "Enter" && !e.shiftKey) {
      e.preventDefault();
      sendCurrentMessage();
    }
  });

  messageInput.addEventListener("input", () => {
    emitTyping(messageInput.value.trim().length > 0);
  });

  mobileMenuBtn.addEventListener("click", () => sidebar.classList.toggle("open"));

  logoutBtn.addEventListener("click", () => {
    if (state.ws) state.ws.close();
    window.location.reload();
  });

  // Helpers
  function roomKey(scope, target) {
    return `${scope.toUpperCase()}:${target.toLowerCase()}`;
  }

  function isCurrentRoom(scope, target) {
    return (
      state.activeChat.scope === scope.toUpperCase() &&
      state.activeChat.target.toLowerCase() === target.toLowerCase()
    );
  }

  function updateConnectionBadge(connected) {
    connectionStatus.textContent = connected ? "Connected" : "Disconnected";
    connectionStatus.classList.toggle("disconnected", !connected);
  }

  function showAuthError(msg) {
    authError.textContent = msg;
    authError.classList.remove("hidden");
  }

  function showToast(msg) {
    toastBanner.textContent = msg;
    toastBanner.classList.remove("hidden");
    setTimeout(() => toastBanner.classList.add("hidden"), 4000);
  }

  function escapeHtml(str) {
    return String(str ?? "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#39;");
  }
})();
