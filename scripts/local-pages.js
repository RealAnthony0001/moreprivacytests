// The published test pages live on upstream's servers, so pages that only this
// suite uses are served to the browser from this computer.
const http = require('node:http');

// Serves pages, a map of path to function that takes the request and returns
// { type, body }. Resolves to { port, close }.
const serveLocalPages = async (pages) => {
  const server = http.createServer(async (request, response) => {
    const { pathname } = new URL(request.url, 'http://localhost');
    try {
      if (!Object.hasOwn(pages, pathname)) {
        response.writeHead(404).end();
        return;
      }
      const { type = 'text/html; charset=utf-8', body = '' } = await pages[pathname](request);
      response.writeHead(200, { 'Content-Type': type, 'Cache-Control': 'no-store' }).end(body);
    } catch (error) {
      console.log('local page failed', pathname, error);
      response.writeHead(500).end();
    }
  });
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });
  return {
    port: server.address().port,
    close: () => {
      server.close();
      server.closeAllConnections();
    }
  };
};

module.exports = { serveLocalPages };
