/**
 * App configuration. Seed content lives in config-seed.js and is re-exported here.
 */

// Sid: paste these two from Supabase → Connect (README step 1). Both are public by design
// (row-level security protects the data), so committing them is fine.
// Never put the service_role / secret key here.
const PROJECT_URL = '';
const PROJECT_ANON_KEY = '';

// The one account this app is for. The sign-in page always starts with it filled in.
// It ships in the public site's code; set it to '' to keep it out.
export const OWNER_EMAIL = 'siddarth.dayasagar@gmail.com';

// The Supabase CLI's published default for every local stack. It opens nothing but localhost.
const LOCAL_URL = 'http://127.0.0.1:54321';
const LOCAL_ANON_KEY = 'sb_publishable_ACJWlzQHlZjBrEguHvfOxg_3BJgxAaH';

const isLocalhost = ['localhost', '127.0.0.1'].includes(globalThis.location?.hostname);
const useLocalStack = isLocalhost && !PROJECT_URL && !PROJECT_ANON_KEY;

/** Where the local stack keeps every email it "sends"; null when the app uses a hosted project. */
export const LOCAL_INBOX_URL = useLocalStack ? 'http://127.0.0.1:54324' : null;

/**
 * On http://localhost with the local stack, open straight into this account: no email, no link.
 * The password is not a secret, since it exists only on this computer's test database.
 * Null on 127.0.0.1 (the end-to-end tests sign in as other people there) and always null when hosted.
 */
export const LOCAL_LOGIN = useLocalStack && globalThis.location.hostname === 'localhost' && OWNER_EMAIL
  ? { email: OWNER_EMAIL, password: 'athlete-os-local' } : null;

export const SUPABASE_URL = useLocalStack ? LOCAL_URL : PROJECT_URL;
export const SUPABASE_ANON_KEY = useLocalStack ? LOCAL_ANON_KEY : PROJECT_ANON_KEY;

export { GATE_DEFAULTS, SEED, buildSeed } from './config-seed.js';
