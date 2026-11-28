package com.chatapp.server;

import com.sun.net.httpserver.HttpExchange;
import com.sun.net.httpserver.HttpHandler;
import com.sun.net.httpserver.HttpServer;

import java.io.File;
import java.io.IOException;
import java.io.OutputStream;
import java.net.InetSocketAddress;
import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.Paths;
import java.util.concurrent.Executors;

/**
 * Lightweight static file HTTP server built with JDK's com.sun.net.httpserver.HttpServer (no Spring).
 * Serves the HTML, CSS, and vanilla JavaScript frontend from the ./web directory.
 */
public class StaticHttpServer {

    private final HttpServer httpServer;
    private final Path webRoot;

    public StaticHttpServer(int port, String webDirectory) throws IOException {
        this.webRoot = Paths.get(webDirectory).toAbsolutePath().normalize();
        this.httpServer = HttpServer.create(new InetSocketAddress(port), 0);
        this.httpServer.createContext("/", new StaticFileHandler());
        this.httpServer.setExecutor(Executors.newFixedThreadPool(4));
    }

    public void start() {
        httpServer.start();
        System.out.println("[StaticHttpServer] Serving frontend from " + webRoot
                + " at http://localhost:" + httpServer.getAddress().getPort());
    }

    public void stop() {
        httpServer.stop(1);
        System.out.println("[StaticHttpServer] HTTP server stopped.");
    }

    private class StaticFileHandler implements HttpHandler {
        @Override
        public void handle(HttpExchange exchange) throws IOException {
            if (!"GET".equalsIgnoreCase(exchange.getRequestMethod())) {
                sendText(exchange, 405, "Method Not Allowed");
                return;
            }

            String requestPath = exchange.getRequestURI().getPath();
            if (requestPath == null || "/".equals(requestPath)) {
                requestPath = "/index.html";
            }

            // Prevent directory traversal outside web/
            Path resolved = webRoot.resolve(requestPath.substring(1)).normalize();
            if (!resolved.startsWith(webRoot)) {
                sendText(exchange, 403, "Forbidden");
                return;
            }

            File file = resolved.toFile();
            if (!file.exists() || file.isDirectory()) {
                sendText(exchange, 404, "404 Not Found: " + requestPath);
                return;
            }

            byte[] bytes = Files.readAllBytes(resolved);
            exchange.getResponseHeaders().set("Content-Type", detectContentType(resolved.toString()));
            exchange.getResponseHeaders().set("Cache-Control", "no-cache");
            exchange.sendResponseHeaders(200, bytes.length);
            try (OutputStream os = exchange.getResponseBody()) {
                os.write(bytes);
            }
        }

        private void sendText(HttpExchange exchange, int status, String body) throws IOException {
            byte[] bytes = body.getBytes();
            exchange.getResponseHeaders().set("Content-Type", "text/plain; charset=UTF-8");
            exchange.sendResponseHeaders(status, bytes.length);
            try (OutputStream os = exchange.getResponseBody()) {
                os.write(bytes);
            }
        }

        private String detectContentType(String filename) {
            String lower = filename.toLowerCase();
            if (lower.endsWith(".html")) return "text/html; charset=UTF-8";
            if (lower.endsWith(".css")) return "text/css; charset=UTF-8";
            if (lower.endsWith(".js")) return "application/javascript; charset=UTF-8";
            if (lower.endsWith(".json")) return "application/json; charset=UTF-8";
            if (lower.endsWith(".svg")) return "image/svg+xml";
            if (lower.endsWith(".png")) return "image/png";
            return "application/octet-stream";
        }
    }
}
