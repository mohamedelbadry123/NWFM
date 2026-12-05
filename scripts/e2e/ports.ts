const rawOffset = process.env.NWFM_E2E_PORT_OFFSET ?? '0';
const offset = Number(rawOffset);
if (!/^\d+$/.test(rawOffset) || offset > 60_444) {
  throw new Error('NWFM_E2E_PORT_OFFSET must be an integer from 0 to 60444.');
}

export const e2ePorts = {
  frontend: 4200 + offset,
  tenantFrontend: 4201 + offset,
  api: 5081 + offset,
  tenantApi: 5082 + offset,
  httpTransport: 5091 + offset,
  smtpTransport: 2525 + offset,
};
