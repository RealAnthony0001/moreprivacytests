const { execSync } = require('child_process');

// Uses the local CA that `mkcert -install` trusts in the macOS keychain.
const setupCertificate = async () => {
  const mkcertPath = execSync('mkcert -CAROOT').toString().trim();
  return {
    keyPath: `${mkcertPath}/rootCA-key.pem`,
    certPath: `${mkcertPath}/rootCA.pem`
  };
};

module.exports = { setupCertificate };
