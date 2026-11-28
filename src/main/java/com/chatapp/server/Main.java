package com.chatapp.server;

import com.chatapp.util.FileStorageManager;

/**
 * Entry point for the Multi-User Chat Application.
 * Launches:
 *   1) StaticHttpServer on port 8080 (serves web/index.html, styles.css, app.js)
 *   2) ChatWebSocketServer on port 8081 (handles live WebSocket connections)
 */
public class Main {

    public static final int HTTP_PORT = 8080;
    public static final int WS_PORT = 8081;

    public static void main(String[] args) {
        StaticHttpServer httpServer = null;
        ChatWebSocketServer wsServer = null;

        try {
            FileStorageManager storageManager = new FileStorageManager();

            wsServer = new ChatWebSocketServer(WS_PORT, storageManager);
            wsServer.start();

            httpServer = new StaticHttpServer(HTTP_PORT, "web");
            httpServer.start();

            final StaticHttpServer finalHttp = httpServer;
            final ChatWebSocketServer finalWs = wsServer;

            Runtime.getRuntime().addShutdownHook(new Thread(() -> {
                System.out.println("\n[Main] Shutting down servers gracefully...");
                finalWs.shutdownGracefully();
                finalHttp.stop();
            }));

            System.out.println("====================================================");
            System.out.println(" Multi-User Chat Application is running!");
            System.out.println(" Open in browser : http://localhost:" + HTTP_PORT);
            System.out.println(" WebSocket server: ws://localhost:" + WS_PORT);
            System.out.println(" Press Ctrl+C to stop.");
            System.out.println("====================================================");
        } catch (Exception e) {
            System.err.println("[Main] Fatal startup error: " + e.getMessage());
            e.printStackTrace();
            if (wsServer != null) {
                wsServer.shutdownGracefully();
            }
            if (httpServer != null) {
                httpServer.stop();
            }
            System.exit(1);
        }
    }
}
