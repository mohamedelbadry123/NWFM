import http from 'node:http';
import { e2ePorts } from './ports.ts';

/** A second origin for the same UI, backed by the second isolated tenant API. */
export function createTenantProxy() {
  return new Promise((resolve, reject) => {
    const server = http.createServer((request, response) => {
      const api = request.url === '/api' || request.url.startsWith('/api/');
      const port = api ? e2ePorts.tenantApi : e2ePorts.frontend;
      const upstream = http.request(
        {
          host: '127.0.0.1',
          port,
          path: request.url,
          method: request.method,
          headers: { ...request.headers, host: `localhost:${port}` },
        },
        (result) => {
          response.writeHead(result.statusCode, result.headers);
          result.pipe(response);
        },
      );
      upstream.on('error', () => {
        response.writeHead(502);
        response.end('Test tenant upstream is unavailable.');
      });
      request.pipe(upstream);
    });
    server.once('error', reject);
    server.listen(e2ePorts.tenantFrontend, '127.0.0.1', () => resolve(server));
  });
}
