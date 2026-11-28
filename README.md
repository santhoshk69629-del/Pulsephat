# Multi-User WebSocket Chat Application (Java 17 + Maven + Vanilla Web)

A multi-user real-time chat web application built with **Java 17**, **Maven**, **Java-WebSocket (`org.java_websocket`)**, JDK's **`com.sun.net.httpserver.HttpServer`**, and a **HTML/CSS/vanilla JavaScript** WhatsApp-style frontend.

## Features
- Unique username registration and login (rejects duplicate online usernames)
- Concurrent multi-user messaging via `ExecutorService` + `ClientHandler`
- Public chat room for all connected users
- Private 1-on-1 messaging (`/msg <username> <text>` or click any user in the sidebar)
- Group chats: create, join, leave, and send messages to group members only
- Live online users list and typing indicators with timestamps
- Persistent file storage (`users.txt`, `history/groups.txt`, `history/public.txt`, `history/private_<userA>_<userB>.txt`, `history/group_<name>.txt`)

## Prerequisites
- **Java 17+** (`java -version`)
- **Apache Maven 3.8+** (`mvn -version`)

## Build & Run Instructions
1. Open a terminal in the project root directory (where `pom.xml` is located).
2. Compile and start the backend + static HTTP server:
   ```bash
   mvn compile exec:java
   ```
3. Open your browser and navigate to:
   ```
   http://localhost:8080
   ```
   *(The static HTML/CSS/JS frontend is served on port `8080` and connects automatically to the Java WebSocket server on `ws://localhost:8081`.)*
4. Open multiple browser tabs or windows at `http://localhost:8080` to simulate multiple users chatting simultaneously.
