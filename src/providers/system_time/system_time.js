// System Time Provider
// Returns normalized DateTimeData

export async function fetchData(config) {
  const { timezone } = config;

  // Validate timezone
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: timezone });
  } catch (e) {
    throw new Error(`Invalid timezone: ${timezone}`);
  }

  const now = new Date();

  return {
    // Return an absolute instant; templates apply the requested timezone when formatting.
    now: now.toISOString(),
    timezone: timezone,
  };
}
