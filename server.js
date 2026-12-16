import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { GoogleGenAI } from '@google/genai';
import { createApp } from './backend/server.js';

const rootDir = dirname(fileURLToPath(import.meta.url));
const indexHtmlPath = resolve(rootDir, 'AeroCAD/Resources/index.html');

const ai = process.env.GEMINI_API_KEY
  ? new GoogleGenAI({ apiKey: process.env.GEMINI_API_KEY })
  : undefined;

const apiApp = createApp({ ai });
const [apiHandler] = apiApp.listeners('request');

const server = createServer(async (request, response) => {
  const url = new URL(request.url || '/', `http://${request.headers.host || 'localhost'}`);

  if ((request.method === 'GET' || request.method === 'HEAD') &&
      (url.pathname === '/' || url.pathname === '/index.html')) {
    try {
      const html = await readFile(indexHtmlPath);
      response.writeHead(200, {
        'Content-Type': 'text/html; charset=utf-8',
        'Cache-Control': 'no-cache',
      });
      response.end(request.method === 'HEAD' ? undefined : html);
    } catch (error) {
      console.error('[AERO-CAD] Failed to serve index.html:', error.message);
      response.writeHead(500, { 'Content-Type': 'text/plain; charset=utf-8' });
      response.end('Failed to load AERO-CAD web application.');
    }
    return;
  }

  if (request.method === 'GET' && url.pathname === '/favicon.ico') {
    response.writeHead(204);
    response.end();
    return;
  }

  return apiHandler(request, response);
});

const port = Number(process.env.PORT || 3000);
server.listen(port, '0.0.0.0', () => {
  console.log(`[AERO-CAD] Server listening on http://0.0.0.0:${port}`);
});
