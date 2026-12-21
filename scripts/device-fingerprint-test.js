// Repeat all domains together so results never span two browser profiles.
const runDeviceProbe = async (probe, resetSession) => {
  try {
    return await probe();
  } catch (error) {
    if (error.websocketCloseCode !== 1006) throw error;
    console.log('Retrying device fingerprint probes after abnormal WebSocket closure');
    await resetSession();
    return probe();
  }
};

module.exports = { runDeviceProbe };
