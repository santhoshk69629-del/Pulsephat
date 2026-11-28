import express from 'express';
import http from 'http';
import fs from 'fs';
import path from 'path';
import crypto from 'crypto';
import { WebSocketServer, WebSocket } from 'ws';
import { createServer as createViteServer } from 'vite';

interface ChatMessage {
  type: 'chat_message';
  id: string;
  messageType: 'PUBLIC' | 'PRIVATE' | 'GROUP' | 'SYSTEM';
  historyKey: string;
  sender: string;
  content: string;
  timestamp: number;
  formattedTime: string;
  formatted: string;
  recipient?: string;
  groupName?: string;
  targetScope?: string;
  targetId?: string;
}

interface GroupRecord {
  name: string;
  createdBy: string;
  createdAt: number;
  members: Set<string>;
}

const PORT = Number(process.env.PORT || 3000);
const DATA_DIR = path.resolve(process.cwd(), 'data');
const HISTORY_DIR = path.join(DATA_DIR, 'history');
const USERS_FILE = path.join(DATA_DIR, 'users.txt');
const GROUPS_FILE = path.join(HISTORY_DIR, 'groups.txt');

fs.mkdirSync(HISTORY_DIR, { recursive: true });

// In-memory server state mirrored with disk persistence
const registeredUsers = new Map<string, { username: string; createdAt: number }>();
const onlineUsers = new Map<string, { username: string; ws: WebSocket }>();
const socketToUser = new Map<WebSocket, string>();
const groups = new Map<string, GroupRecord>();
const historyCache = new Map<string, ChatMessage[]>();

function formatTime(ts: number): string {
  const d = new Date(ts);
  const hh = String(d.getHours()).padStart(2, '0');
  const mm = String(d.getMinutes()).padStart(2, '0');
  const ss = String(d.getSeconds()).padStart(2, '0');
  return `${hh}:${mm}:${ss}`;
}

function privateKey(userA: string, userB: string): string {
  const a = userA.toLowerCase();
  const b = userB.toLowerCase();
  return a <= b ? `private_${a}_${b}` : `private_${b}_${a}`;
}

function sanitizeKey(key: string): string {
  return key.toLowerCase().replace(/[^a-z0-9_-]/g, '_');
}

function historyFilePath(historyKey: string): string {
  return path.join(HISTORY_DIR, `${sanitizeKey(historyKey)}.txt`);
}

function loadUsersFromDisk() {
  if (!fs.existsSync(USERS_FILE)) return;
  const lines = fs.readFileSync(USERS_FILE, 'utf-8').split('\n');
  for (const raw of lines) {
    const line = raw.trim();
    if (!line) continue;
    const [username, ts] = line.split('|');
    if (username) {
      registeredUsers.set(username.toLowerCase(), {
        username,
        createdAt: Number(ts) || Date.now(),
      });
    }
  }
}

function saveUserToDisk(username: string, createdAt: number) {
  fs.appendFileSync(USERS_FILE, `${username}|${createdAt}\n`, 'utf-8');
}

function loadGroupsFromDisk() {
  if (!fs.existsSync(GROUPS_FILE)) return;
  const lines = fs.readFileSync(GROUPS_FILE, 'utf-8').split('\n');
  for (const raw of lines) {
    const line = raw.trim();
    if (!line) continue;
    const [name, createdBy, ts, membersRaw] = line.split('|');
    if (name) {
      const members = new Set<string>(
        (membersRaw || '')
          .split(',')
          .map((m) => m.trim())
          .filter(Boolean)
      );
      groups.set(name.toLowerCase(), {
        name,
        createdBy: createdBy || 'System',
        createdAt: Number(ts) || Date.now(),
        members,
      });
    }
  }
}

function saveGroupsToDisk() {
  const lines: string[] = [];
  for (const grp of groups.values()) {
    lines.push(`${grp.name}|${grp.createdBy}|${grp.createdAt}|${Array.from(grp.members).sort().join(',')}`);
  }
  fs.writeFileSync(GROUPS_FILE, lines.join('\n') + (lines.length ? '\n' : ''), 'utf-8');
}

function loadHistory(historyKey: string): ChatMessage[] {
  if (historyCache.has(historyKey)) {
    return historyCache.get(historyKey)!;
  }
  const file = historyFilePath(historyKey);
  const messages: ChatMessage[] = [];
  if (fs.existsSync(file)) {
    const lines = fs.readFileSync(file, 'utf-8').split('\n');
    for (const raw of lines) {
      const line = raw.trim();
      if (!line) continue;
      try {
        messages.push(JSON.parse(line));
      } catch {
        // skip malformed lines
      }
    }
  }
  messages.sort((a, b) => a.timestamp - b.timestamp);
  historyCache.set(historyKey, messages);
  return messages;
}

function appendMessage(msg: ChatMessage) {
  const list = loadHistory(msg.historyKey);
  list.push(msg);
  if (list.length > 200) list.shift();
  fs.appendFileSync(historyFilePath(msg.historyKey), JSON.stringify(msg) + '\n', 'utf-8');
}

function sendJson(ws: WebSocket, payload: unknown) {
  if (ws.readyState === WebSocket.OPEN) {
    ws.send(JSON.stringify(payload));
  }
}

function broadcastAll(payload: unknown) {
  const str = JSON.stringify(payload);
  for (const client of onlineUsers.values()) {
    if (client.ws.readyState === WebSocket.OPEN) {
      client.ws.send(str);
    }
  }
}

function sendToUser(username: string, payload: unknown) {
  const target = onlineUsers.get(username.toLowerCase());
  if (target) {
    sendJson(target.ws, payload);
  }
}

function sendToGroup(groupName: string, payload: unknown) {
  const grp = groups.get(groupName.toLowerCase());
  if (!grp) return;
  for (const member of grp.members) {
    sendToUser(member, payload);
  }
}

function getOnlineUsernames(): string[] {
  return Array.from(onlineUsers.values())
    .map((u) => u.username)
    .sort((a, b) => a.localeCompare(b, undefined, { sensitivity: 'base' }));
}

function getRegisteredUsernames(): string[] {
  return Array.from(registeredUsers.values())
    .map((u) => u.username)
    .sort((a, b) => a.localeCompare(b, undefined, { sensitivity: 'base' }));
}

function getGroupsSnapshot() {
  return Array.from(groups.values())
    .sort((a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: 'base' }))
    .map((g) => ({
      name: g.name,
      createdBy: g.createdBy,
      members: Array.from(g.members).sort(),
    }));
}

function broadcastPresence() {
  broadcastAll({
    type: 'presence_update',
    onlineUsers: getOnlineUsernames(),
    registeredUsers: getRegisteredUsernames(),
  });
}

function broadcastGroups() {
  broadcastAll({
    type: 'groups_update',
    groups: getGroupsSnapshot(),
  });
}

function deliverMessage(msg: ChatMessage) {
  appendMessage(msg);
  if (msg.messageType === 'PUBLIC') {
    broadcastAll(msg);
  } else if (msg.messageType === 'PRIVATE' && msg.recipient) {
    sendToUser(msg.sender, msg);
    if (msg.sender.toLowerCase() !== msg.recipient.toLowerCase()) {
      sendToUser(msg.recipient, msg);
    }
  } else if (msg.messageType === 'GROUP' && msg.groupName) {
    sendToGroup(msg.groupName, msg);
  } else if (msg.messageType === 'SYSTEM') {
    if (msg.targetScope === 'GROUP' && msg.targetId) {
      sendToGroup(msg.targetId, msg);
    } else {
      broadcastAll(msg);
    }
  }
}

function buildMessage(
  messageType: ChatMessage['messageType'],
  sender: string,
  content: string,
  extra?: { recipient?: string; groupName?: string; targetScope?: string; targetId?: string }
): ChatMessage {
  const timestamp = Date.now();
  const formattedTime = formatTime(timestamp);
  let historyKey = 'public';
  let formatted = `[${formattedTime}] ${sender}: ${content}`;

  if (messageType === 'PRIVATE' && extra?.recipient) {
    historyKey = privateKey(sender, extra.recipient);
    formatted = `[${formattedTime}] [PM ${sender} -> ${extra.recipient}]: ${content}`;
  } else if (messageType === 'GROUP' && extra?.groupName) {
    historyKey = `group_${extra.groupName.toLowerCase()}`;
    formatted = `[${formattedTime}] [Group: ${extra.groupName}] ${sender}: ${content}`;
  } else if (messageType === 'SYSTEM') {
    historyKey =
      extra?.targetScope === 'GROUP' && extra.targetId
        ? `group_${extra.targetId.toLowerCase()}`
        : 'public';
    formatted = `[${formattedTime}] [SYSTEM]: ${content}`;
  }

  return {
    type: 'chat_message',
    id: crypto.randomUUID(),
    messageType,
    historyKey,
    sender,
    content,
    timestamp,
    formattedTime,
    formatted,
    ...extra,
  };
}

function collectJavaProjectFiles(): Array<{ path: string; language: string; content: string }> {
  const root = process.cwd();
  const files: Array<{ path: string; language: string; content: string }> = [];

  const fixedPaths = ['pom.xml', 'README.md', 'web/index.html', 'web/styles.css', 'web/app.js'];
  for (const rel of fixedPaths) {
    const abs = path.join(root, rel);
    if (fs.existsSync(abs)) {
      const ext = path.extname(rel).slice(1);
      files.push({ path: rel, language: ext === 'js' ? 'javascript' : ext, content: fs.readFileSync(abs, 'utf-8') });
    }
  }

  const javaRoot = path.join(root, 'src', 'main', 'java');
  function walk(dir: string) {
    if (!fs.existsSync(dir)) return;
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        walk(full);
      } else if (entry.name.endsWith('.java')) {
        files.push({
          path: path.relative(root, full),
          language: 'java',
          content: fs.readFileSync(full, 'utf-8'),
        });
      }
    }
  }
  walk(javaRoot);
  return files;
}

async function startServer() {
  loadUsersFromDisk();
  loadGroupsFromDisk();

  const app = express();
  const server = http.createServer(app);
  const wss = new WebSocketServer({ server, path: '/ws' });

  app.get('/api/project-files', (_req, res) => {
    res.json({ files: collectJavaProjectFiles() });
  });

  wss.on('connection', (ws) => {
    ws.on('message', (raw) => {
      try {
        const data = JSON.parse(raw.toString());
        const type = String(data.type || '').toLowerCase();

        if (type === 'login' || type === 'register') {
          const username = String(data.username || '').trim();
          const mode = String(data.mode || (type === 'register' ? 'register' : 'auto'));

          if (!/^[a-zA-Z0-9_.-]{2,24}$/.test(username)) {
            sendJson(ws, {
              type: 'error',
              code: 'INVALID_MESSAGE',
              message: "Username must be 2-24 characters (letters, numbers, '_', '-', '.').",
            });
            return;
          }

          const key = username.toLowerCase();
          if (key === 'system' || onlineUsers.has(key)) {
            sendJson(ws, {
              type: 'error',
              code: 'DUPLICATE_USERNAME',
              message: `Username '${username}' is already taken or currently online. Please choose another.`,
            });
            return;
          }

          const existing = registeredUsers.get(key);
          if (mode === 'register' && existing) {
            sendJson(ws, {
              type: 'error',
              code: 'DUPLICATE_USERNAME',
              message: `Username '${username}' is already registered. Use Join / Sign In instead.`,
            });
            return;
          }

          const canonicalName = existing ? existing.username : username;
          if (!existing) {
            const now = Date.now();
            registeredUsers.set(key, { username: canonicalName, createdAt: now });
            saveUserToDisk(canonicalName, now);
          }

          onlineUsers.set(key, { username: canonicalName, ws });
          socketToUser.set(ws, key);

          sendJson(ws, {
            type: 'login_success',
            username: canonicalName,
            onlineUsers: getOnlineUsernames(),
            registeredUsers: getRegisteredUsernames(),
            groups: getGroupsSnapshot(),
          });

          sendJson(ws, {
            type: 'history',
            scope: 'PUBLIC',
            target: 'public',
            messages: loadHistory('public'),
          });

          broadcastPresence();
          deliverMessage(buildMessage('SYSTEM', 'System', `${canonicalName} joined the chat.`, {
            targetScope: 'PUBLIC',
            targetId: 'public',
          }));
          return;
        }

        const userKey = socketToUser.get(ws);
        if (!userKey || !onlineUsers.has(userKey)) {
          sendJson(ws, { type: 'error', code: 'INVALID_MESSAGE', message: 'Please log in first.' });
          return;
        }
        const sender = onlineUsers.get(userKey)!.username;

        if (type === 'public_message') {
          const content = String(data.content || '').trim();
          if (!content) {
            sendJson(ws, { type: 'error', code: 'INVALID_MESSAGE', message: 'Message cannot be empty.' });
            return;
          }
          if (content.startsWith('/msg ')) {
            const rest = content.slice(5).trim();
            const spaceIdx = rest.indexOf(' ');
            if (spaceIdx <= 0 || spaceIdx === rest.length - 1) {
              sendJson(ws, { type: 'error', code: 'INVALID_MESSAGE', message: 'Usage: /msg <username> <message>' });
              return;
            }
            const targetName = rest.slice(0, spaceIdx).trim();
            const text = rest.slice(spaceIdx + 1).trim();
            const targetUser = registeredUsers.get(targetName.toLowerCase());
            if (!targetUser) {
              sendJson(ws, {
                type: 'error',
                code: 'USER_NOT_FOUND',
                message: `User '${targetName}' does not exist or is not registered.`,
              });
              return;
            }
            deliverMessage(buildMessage('PRIVATE', sender, text, { recipient: targetUser.username }));
            return;
          }
          deliverMessage(buildMessage('PUBLIC', sender, content));
        } else if (type === 'private_message') {
          const recipient = String(data.recipient || '').trim();
          const content = String(data.content || '').trim();
          const targetUser = registeredUsers.get(recipient.toLowerCase());
          if (!targetUser) {
            sendJson(ws, {
              type: 'error',
              code: 'USER_NOT_FOUND',
              message: `User '${recipient}' does not exist or is not registered.`,
            });
            return;
          }
          if (!content) {
            sendJson(ws, { type: 'error', code: 'INVALID_MESSAGE', message: 'Message cannot be empty.' });
            return;
          }
          deliverMessage(buildMessage('PRIVATE', sender, content, { recipient: targetUser.username }));
        } else if (type === 'create_group') {
          const groupName = String(data.groupName || '').trim();
          if (!/^[a-zA-Z0-9_\- ]{2,32}$/.test(groupName)) {
            sendJson(ws, {
              type: 'error',
              code: 'INVALID_MESSAGE',
              message: 'Group name must be 2-32 alphanumeric characters.',
            });
            return;
          }
          const gKey = groupName.toLowerCase();
          if (groups.has(gKey)) {
            sendJson(ws, {
              type: 'error',
              code: 'INVALID_MESSAGE',
              message: `Group '${groupName}' already exists.`,
            });
            return;
          }
          groups.set(gKey, {
            name: groupName,
            createdBy: sender,
            createdAt: Date.now(),
            members: new Set([sender]),
          });
          saveGroupsToDisk();
          broadcastGroups();
          deliverMessage(
            buildMessage('SYSTEM', 'System', `${sender} created group '${groupName}'.`, {
              targetScope: 'GROUP',
              targetId: groupName,
              groupName,
            })
          );
          sendJson(ws, {
            type: 'history',
            scope: 'GROUP',
            target: groupName,
            messages: loadHistory(`group_${gKey}`),
          });
        } else if (type === 'join_group') {
          const groupName = String(data.groupName || '').trim();
          const grp = groups.get(groupName.toLowerCase());
          if (!grp) {
            sendJson(ws, {
              type: 'error',
              code: 'GROUP_NOT_FOUND',
              message: `Group '${groupName}' was not found.`,
            });
            return;
          }
          if (!grp.members.has(sender)) {
            grp.members.add(sender);
            saveGroupsToDisk();
            broadcastGroups();
            deliverMessage(
              buildMessage('SYSTEM', 'System', `${sender} joined '${grp.name}'.`, {
                targetScope: 'GROUP',
                targetId: grp.name,
                groupName: grp.name,
              })
            );
          }
          sendJson(ws, {
            type: 'history',
            scope: 'GROUP',
            target: grp.name,
            messages: loadHistory(`group_${grp.name.toLowerCase()}`),
          });
        } else if (type === 'leave_group') {
          const groupName = String(data.groupName || '').trim();
          const grp = groups.get(groupName.toLowerCase());
          if (!grp) {
            sendJson(ws, {
              type: 'error',
              code: 'GROUP_NOT_FOUND',
              message: `Group '${groupName}' was not found.`,
            });
            return;
          }
          if (grp.members.delete(sender)) {
            saveGroupsToDisk();
            broadcastGroups();
            deliverMessage(
              buildMessage('SYSTEM', 'System', `${sender} left '${grp.name}'.`, {
                targetScope: 'GROUP',
                targetId: grp.name,
                groupName: grp.name,
              })
            );
          }
        } else if (type === 'group_message') {
          const groupName = String(data.groupName || '').trim();
          const content = String(data.content || '').trim();
          const grp = groups.get(groupName.toLowerCase());
          if (!grp) {
            sendJson(ws, {
              type: 'error',
              code: 'GROUP_NOT_FOUND',
              message: `Group '${groupName}' was not found.`,
            });
            return;
          }
          if (!grp.members.has(sender)) {
            sendJson(ws, {
              type: 'error',
              code: 'INVALID_MESSAGE',
              message: `You must join group '${grp.name}' before sending messages.`,
            });
            return;
          }
          if (!content) {
            sendJson(ws, { type: 'error', code: 'INVALID_MESSAGE', message: 'Message cannot be empty.' });
            return;
          }
          deliverMessage(buildMessage('GROUP', sender, content, { groupName: grp.name }));
        } else if (type === 'get_history') {
          const scope = String(data.scope || 'PUBLIC').toUpperCase();
          const target = String(data.target || 'public').trim();
          let key = 'public';
          if (scope === 'PRIVATE') {
            key = privateKey(sender, target);
          } else if (scope === 'GROUP') {
            key = `group_${target.toLowerCase()}`;
          }
          sendJson(ws, {
            type: 'history',
            scope,
            target,
            messages: loadHistory(key),
          });
        } else if (type === 'typing') {
          const scope = String(data.scope || 'PUBLIC').toUpperCase();
          const target = String(data.target || 'public').trim();
          const isTyping = Boolean(data.isTyping);
          const payload = { type: 'typing', sender, scope, target, isTyping };
          if (scope === 'PRIVATE') {
            sendToUser(target, payload);
          } else if (scope === 'GROUP') {
            const grp = groups.get(target.toLowerCase());
            if (grp && grp.members.has(sender)) {
              for (const m of grp.members) {
                if (m.toLowerCase() !== userKey) sendToUser(m, payload);
              }
            }
          } else {
            for (const [k, client] of onlineUsers.entries()) {
              if (k !== userKey) sendJson(client.ws, payload);
            }
          }
        }
      } catch {
        sendJson(ws, { type: 'error', code: 'INVALID_MESSAGE', message: 'Malformed JSON payload.' });
      }
    });

    ws.on('close', () => {
      const userKey = socketToUser.get(ws);
      socketToUser.delete(ws);
      if (userKey && onlineUsers.get(userKey)?.ws === ws) {
        const username = onlineUsers.get(userKey)!.username;
        onlineUsers.delete(userKey);
        broadcastPresence();
        deliverMessage(
          buildMessage('SYSTEM', 'System', `${username} left the chat.`, {
            targetScope: 'PUBLIC',
            targetId: 'public',
          })
        );
      }
    });
  });

  if (process.env.NODE_ENV !== 'production') {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    app.use(express.static(path.resolve(process.cwd(), 'dist')));
  }

  server.listen(PORT, '0.0.0.0', () => {
    console.log(`PulseChat WebSocket & Preview server listening on http://localhost:${PORT}`);
  });
}

startServer();
