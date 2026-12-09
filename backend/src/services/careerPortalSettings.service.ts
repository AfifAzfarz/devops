import prisma from "../config/database.js";

/**
 * Public careers portal configuration. Kept separate from the helpdesk portal
 * so enabling one does not open the other. Written through the authenticated
 * Settings bulk route by a superadmin; only the site key and enabled flag are
 * ever returned to anonymous visitors.
 */
export const CAREERS_SETTING_PREFIX = "careers_portal.";

export interface CareersPortalConfig {
  enabled: boolean;
  subdomain: string;
  turnstileSiteKey: string;
  turnstileSecretKey: string;
  staffNotifyEmail: string;
}

const TEST_SITE_KEY = "1x00000000000000000000AA";
const TEST_SECRET_KEY = "1x0000000000000000000000000000000AA";

export const CAREERS_PORTAL_DEFAULTS: CareersPortalConfig = {
  enabled: false,
  subdomain: "",
  turnstileSiteKey: TEST_SITE_KEY,
  turnstileSecretKey: TEST_SECRET_KEY,
  staffNotifyEmail: "",
};

function coerceBool(value: unknown): boolean {
  return value === true || value === "true" || value === "1";
}

export async function getCareersConfig(): Promise<CareersPortalConfig> {
  const rows = await prisma.setting.findMany({
    where: { key: { startsWith: CAREERS_SETTING_PREFIX } },
  });
  const map = new Map(rows.map((row) => [row.key, row.value]));
  const read = (suffix: keyof CareersPortalConfig): unknown =>
    map.get(`${CAREERS_SETTING_PREFIX}${suffix}`);

  const storedSecret = String(read("turnstileSecretKey") ?? "");
  const secretIsTestKey = storedSecret === TEST_SECRET_KEY || !storedSecret;

  return {
    enabled: coerceBool(read("enabled") ?? CAREERS_PORTAL_DEFAULTS.enabled),
    subdomain: String(read("subdomain") ?? CAREERS_PORTAL_DEFAULTS.subdomain),
    turnstileSiteKey: String(read("turnstileSiteKey") ?? CAREERS_PORTAL_DEFAULTS.turnstileSiteKey),
    // Production must configure a real key: the test key would make captcha
    // effectively disabled on a public form.
    turnstileSecretKey:
      process.env.NODE_ENV === "production" && secretIsTestKey
        ? ""
        : storedSecret || CAREERS_PORTAL_DEFAULTS.turnstileSecretKey,
    staffNotifyEmail: String(read("staffNotifyEmail") ?? CAREERS_PORTAL_DEFAULTS.staffNotifyEmail),
  };
}

export async function getPublicCareersConfig() {
  const { enabled, subdomain, turnstileSiteKey } = await getCareersConfig();
  return { enabled, subdomain, turnstileSiteKey };
}
