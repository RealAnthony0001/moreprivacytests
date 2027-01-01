const { isIPv4 } = require('node:net');

// Hosted runners send connections from a pair of neighboring addresses, so the
// runner and the browser can show different ones without anything being hidden.
// Count IPv4 addresses in the same /24 network as the same host.
const sameNetwork = (a, b) => {
  const [first, second] = [a, b].map(ip => String(ip).trim().replace(/^::ffff:/i, ''));
  if (!isIPv4(first) || !isIPv4(second)) return first === second;
  const network = ip => ip.slice(0, ip.lastIndexOf('.'));
  return network(first) === network(second);
};

module.exports = { sameNetwork };
