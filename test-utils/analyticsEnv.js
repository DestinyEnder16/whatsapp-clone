// Tests run as a development bundle, which sends no analytics by default (see
// src/services/analytics/policy.ts). Turn it on; the SDK itself is always faked.
process.env.EXPO_PUBLIC_ANALYTICS_IN_DEV = 'true';
